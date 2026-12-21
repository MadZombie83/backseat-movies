"""Validate release evidence in the tagged revision after a successful assessment."""
import json
import os
from pathlib import Path
import re


def validate(record, tag):
    def require(condition):
        if not condition:
            raise ValueError('Missing or invalid release evidence')

    require(tag and record['version'] == tag)
    agents = [record[k].strip().casefold() for k in ['fix_agent','review_agent']]
    require(all(agents) and agents[0] != agents[1])
    require(record['regression_result'] == 'passed' and record['regression_run'].strip())
    require(isinstance(record['findings'], list))
    for item in record['findings']:
        require(re.fullmatch('[a-f0-9]{24}', item['id']))
        require(item['severity'] in ['LOW','MEDIUM','HIGH','CRITICAL'])
        require(item['remediation'].strip() and item['verification'].strip())
        require(item['status'] in ['verified-fixed','verified-false-positive'])


if __name__ == '__main__':
    validate(json.loads(Path(__file__).with_name('review.json').read_text()),
             os.environ['RELEASE_VERSION'])
