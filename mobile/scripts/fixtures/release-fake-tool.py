#!/usr/bin/env python3
"""Local release-test executable. Never reads credentials or opens a network connection."""
import json
import os
import sys
from pathlib import Path

name = Path(sys.argv[0]).name
args = sys.argv[1:]
assert 'NODE_USE_SYSTEM_CA' not in os.environ
assert 'NODE_ENV' not in os.environ
assert os.environ.get('ASC_CONFIG') == 'not-a-file-for-tests'
with open(os.environ['FAKE_LOG'], 'a') as log:
    log.write(json.dumps({'name': name, 'args': args, 'server': os.environ.get('REALTI_SERVER'),
                          'build': os.environ.get('REALTI_BUILD_NUMBER'), 'team': os.environ.get('APPLE_TEAM_ID'),
                          'configForwarded': True}) + '\n')
if name == 'sips':
    print('hasAlpha: no\npixelWidth: 1024\npixelHeight: 1024')
elif name == 'asc.py':
    def flag(key):
        return args[args.index(key) + 1]
    if args[0] == 'api':
        result = {'data': [{'attributes': {'identifier': 'com.jongodb.realti', 'seedId': 'TEAM123456'}}]}
    elif args[0] == 'app':
        result = {'apps': [{'id': 'app-1', 'bundleId': 'com.jongodb.realti'}]}
    elif args[0] == 'builds':
        result = {'builds': [{'id': 'build-8', 'build': flag('--build') if '--build' in args else '7',
                              'version': '0.2.0', 'processingState': 'VALID'}]}
    elif args[0] == 'whats-new':
        notes = Path(flag('--text-file')).read_text()
        assert notes.startswith('Server: beta.\n\n## v0.2.0') and len(notes) <= 4000
        result = {'plan': [{'sent': True}]}
    else:
        raise AssertionError('Unexpected fake asc.py command')
    Path(flag('--out')).write_text(json.dumps(result))
