#!/usr/bin/env python3
"""Are ca_profile.xml and templates/*.xml what Unraid's Community Applications expects? Run by CI."""
import pathlib
import sys
import xml.etree.ElementTree as ET

root, wrong = pathlib.Path(__file__).resolve().parent.parent, []
text = lambda e, tag: (e.findtext(tag) or '').strip()
profile = ET.parse(root / 'ca_profile.xml').getroot()
if profile.tag != 'CommunityApplications' or not text(profile, 'Profile'):
    wrong.append('ca_profile.xml: no <Profile>')
files = sorted((root / 'templates').glob('*.xml'))
if not files:
    wrong.append('templates/: no template')
for f in files:
    t = ET.parse(f).getroot()
    wrong += [f'{f.name}: no <{tag}>' for tag in ('Name', 'Repository', 'Overview', 'Project', 'Support', 'Category', 'Icon') if not text(t, tag)]
    if t.tag != 'Container' or text(t, 'Repository') != text(t, 'Repository').lower():
        wrong.append(f'{f.name}: not a container template, or capital letters in <Repository>')
    for c in t.iter('Config'):
        wrong += [f'{f.name}: {c.get("Name")} has no {a}' for a in ('Name', 'Target', 'Default', 'Mode', 'Description', 'Type', 'Display', 'Required', 'Mask') if c.get(a) is None]
        if 'PASSWORD' in c.get('Target', '') and (c.get('Mask') != 'true' or (c.text or '').strip()):
            wrong.append(f'{f.name}: {c.get("Name")} has to be masked and empty')
print('\n'.join(wrong) or f'{len(files)} template and the profile are fine')
sys.exit(bool(wrong))
