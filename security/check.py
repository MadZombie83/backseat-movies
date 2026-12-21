"""Chezburber Studios defensive checks. Only normalized metadata leaves memory."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
IMAGES = json.loads((HERE / 'images.json').read_text())
COMMANDS = {
    'gitleaks': 'dir --no-banner --redact=100 --ignore-gitleaks-allow --report-format json --report-path /out/report.json /src',
    'semgrep': 'semgrep scan --metrics=off --disable-version-check --disable-nosem --json --config /src/security/rules.yml /src',
    'trivy': 'fs --quiet --scanners vuln,misconfig --format json --ignorefile /dev/null /src',
    'osv': 'scan source --recursive --format json /src',
}
FIX = dict(gitleaks='Revoke, rotate and remove the credential',
           semgrep='Check TLS validation and restore secure defaults',
           trivy='Update affected component or correct configuration',
           osv='Upgrade or replace affected dependency')


def parse(tool, data):
    if tool == 'gitleaks':
        if not isinstance(data, list):
            raise ValueError
        for item in data:
            yield item['RuleID'], 'HIGH', item['File'], item['StartLine']
    elif tool == 'semgrep':
        for item in data['results']:
            yield item['check_id'], 'UNKNOWN', item['path'], item['start']['line']
        if data['errors'] or not data['paths']['scanned']:
            raise ValueError
    elif tool == 'trivy':
        if data['SchemaVersion'] != 2 or not data.get('Results'):
            raise ValueError
        for result in data['Results']:
            for field, key in [('Vulnerabilities', 'VulnerabilityID'), ('Misconfigurations', 'ID')]:
                for item in result.get(field, []):
                    yield item[key], item['Severity'], result['Target'], item.get('PkgName', '')
    else:
        for result in data['results']:
            for package in result['packages']:
                for item in package['vulnerabilities']:
                    yield item['id'], item.get('database_specific', {}).get('severity','UNKNOWN'), result['source']['path'], package['package']['name']


def scan(tool, src):
    result = dict(status='failed', findings=[])
    command = ['docker', 'run', '--rm', '--cap-drop=ALL', '--security-opt=no-new-privileges',
               '-v', f'{src}:/src:ro', '-w', '/src']
    if os.getenv('STUDIO_CACHED_ONLY') == '1':
        command += ['--pull=never']
    ca = Path('/etc/ssl/certs/ca-certificates.crt')
    if tool in ('osv','trivy') and ca.is_file():
        command += ['-v', f'{ca}:{ca}:ro']
    if tool in ('semgrep', 'gitleaks'):
        command += ['--network=none']
    try:
        with tempfile.TemporaryDirectory() as private:
            temp = private + "/out"
            os.mkdir(temp)
            target = Path(temp) / 'report.json'
            if tool == 'gitleaks':
                os.chmod(temp, 0o777)
                command += ['-v', f'{temp}:/out']
            run = subprocess.run(command + [IMAGES[tool]] + COMMANDS[tool].split(),
                                 capture_output=True, timeout=600)
            if tool == 'gitleaks' and target.is_file():
                run.stdout = target.read_bytes()
        result['exit'] = run.returncode
        for marker, reason in [(b'x509:', 'TLS validation failed'), (b'no space left', 'Storage exhausted'), (b'permission denied', 'Access denied')]:
            if marker in run.stderr:
                result['reason'] = reason
                result['exit'] = run.returncode or 125
        for rule, severity, path, detail in parse(tool, json.loads(run.stdout or (b'[]' if tool == 'gitleaks' and run.returncode == 0 else b''))):
            if severity == 'MODERATE':
                severity = 'MEDIUM'
            key = json.dumps([tool, rule, path, detail]).encode()
            result['findings'].append(dict(
                id=hashlib.sha256(key).hexdigest()[:24],
                advisory=rule if re.fullmatch(r'CVE-[0-9]{4}-[0-9]+|GHSA-[a-z0-9-]{14}', rule) else 'private',
                severity=severity if severity in ('LOW','MEDIUM','HIGH','CRITICAL') else 'UNKNOWN',
                remediation=FIX[tool], verification='pending'))
        if 'reason' not in result and (run.returncode == 0 or (tool in ('osv','gitleaks') and run.returncode == 1 and result['findings'])):
            result['status'] = 'findings' if result['findings'] else 'passed'
    except (ValueError, TypeError, KeyError, OSError, subprocess.TimeoutExpired, AttributeError) as error:
        result['error'] = type(error).__name__
    return result


def main():
    os.chdir(HERE.parent)
    commit = subprocess.check_output(['git','rev-parse','HEAD'], text=True).strip()
    report = dict(schema=1, commit=commit, images=IMAGES, version=os.getenv('GITHUB_REF_NAME') if os.getenv('GITHUB_REF_TYPE') == 'tag' else commit, checks={},
                  exclusions=['Untracked files, working changes, Git history, binaries and generated packages',
                              'Semgrep limited to checked-in TLS rules. Scanner defaults and ecosystem limits apply.'],
                  untested=['Runtime and active testing, ZAP, fuzzing, live integrations',
                            'Manual review and regression evidence required separately'])
    output = Path('security-results')
    output.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory() as base:
        src = base + '/source'
        os.mkdir(src)
        subprocess.run(['git','archive','--format=tar','-o',src+'.tar',commit], check=True)
        try:
            subprocess.run(['tar','-xf',src+'.tar','-C',src], check=True)
        finally:
            Path(src+'.tar').unlink()
        subprocess.run(['chmod','-R','a+rX',src], check=True)
        for tool in COMMANDS:
            check = report['checks'][tool] = scan(tool, src)
            print(tool, check['status'], len(check['findings']), flush=True)
    report['blocked'] = any(c['status'] != 'passed' for c in report['checks'].values())
    (output / f'{commit}.json').write_text(json.dumps(report, indent=2)+'\n')
    return int(report['blocked'])


if __name__ == '__main__':
    raise SystemExit(main())
