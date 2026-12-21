import json
import unittest
from unittest.mock import patch
from subprocess import CompletedProcess
from check import scan
from release import validate


class Policy(unittest.TestCase):
    def test_review(self):
        valid = dict(version='v1',fix_agent='a',review_agent='b',
                     regression_run='run-42',regression_result='passed',findings=[])
        validate(valid,'v1')
        for change in [dict(version='v2'),dict(review_agent=' A '),
                       dict(regression_result='failed'),dict(regression_run=''),
                       dict(findings=[dict(id='a'*24,severity='HIGH',remediation='planned',
                                           verification='pending',status='open')])]:
            with self.assertRaises(ValueError):
                validate(valid | change, 'v1')

    @patch('check.subprocess.run')
    def test_reports(self, run):
        private = 'synthetic-private-value'
        for name, raw in [
            ('gitleaks',[dict(RuleID='test',File=private,StartLine=1,Secret=private)]),
            ('semgrep',dict(results=[dict(check_id='tls',path=private,start=dict(line=1))],
                            errors=[],paths=dict(scanned=[private]))),
            ('osv',dict(results=[dict(source=dict(path=private),packages=[
                dict(package=dict(name=private),vulnerabilities=[dict(id='GHSA-aaaa-bbbb-cccc')])])])),
            ('trivy',dict(SchemaVersion=2,Results=[dict(Target=private,Vulnerabilities=[
                dict(VulnerabilityID='CVE-2025-1234',Severity='HIGH')])]))]:
            run.return_value = CompletedProcess([],0,json.dumps(raw).encode(),b'')
            result = scan(name,'/example')
            self.assertEqual(result['status'],'findings')
            self.assertNotIn(private,json.dumps(result))
            run.return_value = CompletedProcess([],125,b'',b'')
            self.assertEqual(scan(name,'/example')['status'],'failed')


if __name__ == '__main__':
    unittest.main()
