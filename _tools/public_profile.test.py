"""Offline profile regressions. All negative fixtures use in-memory copies."""
from copy import deepcopy
import json
import re
import sys
import unittest

sys.dont_write_bytecode = True
from public_profile import CONTEXT, ORIGIN, ROOT, Source, check_links, digest, render, sources


class PublicProfile(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data, cls.pages, cls.resume = sources()
        cls.files = render(cls.data, cls.pages, cls.resume)
        cls.profile = json.loads(cls.files['profile.json'])
        cls.index = cls.files['llms.txt']

    def test_published_files(self):
        self.assertEqual(set(self.files), {'llms.txt', 'profile.json'})
        for name, text in self.files.items():
            self.assertEqual((ROOT / name).read_bytes(), text.encode())
        self.assertTrue(self.index.startswith('# Roman Di Domizio\n\n> '))
        self.assertIn(self.profile['summary'], self.index)
        links = re.findall(r'\]\(([^)]+)\)', self.index)
        self.assertTrue(all(link.startswith('https://') for link in links))
        self.assertTrue({self.profile['url'], self.profile['resumeUrl'], self.profile['contact']['url'],
                         *(r['url'] for r in self.profile['experience'])} <= set(links))
        self.assertEqual(self.data['version'], self.profile['source']['version'])

    def test_exact_highlights_and_attribution(self):
        facts = {row['id']: row for row in self.data['facts']}
        for group in ('experience', 'projects', 'education', 'certifications', 'training', 'studying', 'interests'):
            for entry in self.profile[group]:
                for key, text in entry['highlights'].items():
                    self.assertEqual(facts[key]['text'], text)
                    self.assertEqual(facts[key]['attribution'], entry['attribution'])
                    self.assertEqual(ORIGIN + facts[key]['url'], entry['url'])

    def test_distinguish_work_design_study_and_training(self):
        roles = self.profile['experience']
        self.assertEqual([r['id'] for r in roles if r['current']], ['assurance'])
        self.assertEqual(len(roles), 7)
        self.assertIsNone(roles[0]['endDate'])
        self.assertEqual(roles[2]['workMode'], 'Hybrid')
        self.assertEqual(roles[3]['roleType'], 'Internship')
        self.assertEqual(roles[4]['roleType'], 'Volunteer')
        self.assertRegex(roles[0]['highlights']['leadership'].lower(), 'one of .{0,16}three projects')
        self.assertIn('before peer review', roles[0]['highlights']['reports'])
        self.assertIn('including human review', roles[0]['highlights']['verification'])
        self.assertIn('projections', roles[2]['highlights']['projection'])
        self.assertEqual([c['name'] for c in self.profile['certifications']], ['CompTIA Security+'])
        self.assertEqual([t['name'] for t in self.profile['training']], ['NASA Open Science 101'])
        projects = {p['id']: p for p in self.profile['projects']}
        self.assertEqual(projects['sugar']['startDate'], '2024-09')
        self.assertIn('design', projects['local-ai']['stage'])
        self.assertIn('course', projects['curiosity']['stage'])
        self.assertIn('overlap', projects['curiosity']['highlights'])

    def test_skill_coverage(self):
        skills = {s['name']: s for s in self.profile['skills']}
        tags = {name for _, name in self.pages['index'].skills}
        self.assertEqual(set(skills), tags - {'AWS'} | {'scikit-learn'} | CONTEXT.keys())
        self.assertEqual(self.profile['studying'][0]['name'], 'AWS infrastructure design')
        self.assertEqual(skills['Shared memory']['scope'], 'Design')
        self.assertEqual(skills['GitLab SAST']['evidenceUrls'], [ORIGIN + '/#skills'])
        self.assertEqual(skills['Kubernetes']['evidenceUrls'], [ORIGIN + '/experience.html#weownnet'])
        self.assertEqual(skills['Software assurance']['evidenceIds'], ['current', 'assessment'])
        self.assertEqual(skills['Cybersecurity assessments']['evidenceIds'][0], 'assessment')
        self.assertEqual(skills['Static application security testing (SAST)']['scope'], 'Review of findings')
        self.assertEqual(skills['GitLab SAST']['scope'], 'Listed skill')
        self.assertEqual(skills['User stories']['evidenceIds'], ['verse-team'])
        self.assertEqual(skills['Acceptance criteria']['evidenceIds'], ['verse-team', 'process'])
        self.assertEqual(skills['User stories']['evidenceUrls'], [ORIGIN + '/experience.html#walkxr'])
        self.assertNotIn('AWS', skills)
        self.assertEqual(skills['LangGraph']['scope'], 'Design handoff')
        self.assertIn('Proposed', skills['vLLM']['scope'])
        self.assertIn('teamApiTechnologies', self.profile['projects'][0])
        self.assertNotIn('Node.js', skills)
        self.assertTrue(all(s['evidenceUrls'] and s['scope'] for s in skills.values()))
        by_id = {row['id']: row for row in self.data['facts']}
        for skill in skills.values():
            if skill['scope'] != 'Listed skill':
                self.assertTrue(skill['evidenceIds'])
            for key in skill['evidenceIds']:
                self.assertIn(ORIGIN + by_id[key]['url'], skill['evidenceUrls'])

    def test_demo_provenance_is_attached_to_each_example(self):
        section = self.profile['independentDemos']
        self.assertIn('Independent', section['scope'])
        links = {example['contextUrl'] for example in section['examples']}
        self.assertEqual(len(links), 9)
        for example in section['examples']:
            self.assertNotIn('?', example['url'])
            self.assertTrue(example['relatedWork']['url'].startswith(ORIGIN))
            self.assertTrue(example['relatedWork']['skills'])
            keys = example['relatedWork']['evidenceIds']
            self.assertTrue(keys)
            self.assertTrue(any(set(keys) <= entry['highlights'].keys()
                                for group in ('experience', 'projects') for entry in self.profile[group]))
            self.assertTrue(example['dataOrigin'])
            self.assertTrue(example['execution'])
        self.assertEqual(section['examples'][0]['dataOrigin'], 'Fictional observatory')
        self.assertEqual(section['examples'][0]['relatedWork']['url'], self.profile['experience'][0]['url'])
        self.assertEqual(section['examples'][-1]['dataOrigin'], 'Recorded NASA data')
        self.assertEqual(section['examples'][-1]['execution'], 'Browser inference')
        self.assertEqual(section['examples'][1]['execution'], 'Local drafting')
        self.assertIn('/projects.html#property', self.index)
        self.assertIn('five-fold cross-validation', self.index)

    def test_removed_tools_and_execution_labels_in_linked_sections_fail(self):
        for slug, item in [('experience', 'Braintrust'), ('experience', 'Tailwind CSS'),
                           ('experience', 'Figma'), ('curiosity', 'NumPy'),
                           ('projects', 'GDB'), ('sugar', 'Express'), ('labs', 'Browser inference')]:
            with self.subTest(slug=slug, item=item):
                html = (ROOT / (slug + '.html')).read_text()
                changed = Source(html.replace(item, 'a different tool'))
                self.assertIn(item, self.pages[slug].text('main'))
                with self.assertRaisesRegex(ValueError, 'Review '):
                    render(self.data, {**self.pages, slug: changed}, self.resume)

    def test_text_guide_uses_current_claims_when_attribution_changes(self):
        data = deepcopy(self.data)
        fact = next(row for row in data['facts'] if row['id'] == 'verse-design')
        old = 'built WalkXR’s first retrieval pipeline'
        new = 'contributed to a retrieval pipeline'
        self.assertIn(old, fact['text'])
        fact['text'] = fact['text'].replace(old, new)
        data['version'] = 'public-' + digest(data['facts'])[:24]
        pages = {**self.pages, 'experience': Source((ROOT / 'experience.html').read_text()
                 .replace('built the first retrieval pipeline', new))}
        for value in render(data, pages, self.resume).values():
            self.assertIn(new, value)
            self.assertNotIn(old, value)
        self.assertIn(self.profile['source']['latestEvidenceDate'], self.index)
        self.assertIn(self.profile['source']['evidenceUrl'], self.index)
        self.assertIn('/film.html#transcript', self.index)
        self.assertIn('/labs.html', self.index)

    def test_visible_discovery_is_required(self):
        for slug in ('index', 'about', 'ask'):
            for href in ('/profile.json', '/llms.txt'):
                with self.subTest(slug=slug, href=href):
                    raw = (ROOT / (slug + '.html')).read_text()
                    hidden = Source(raw.replace(f'<a href="{href}"', f'<a hidden href="{href}"'))
                    self.assertNotIn(href, hidden.readable)
                    with self.assertRaisesRegex(ValueError, 'direct profile'):
                        render(self.data, {**self.pages, slug: hidden}, self.resume)
        for slug in ('index', 'about'):
            raw = (ROOT / (slug + '.html')).read_text().replace('rel="alternate"', 'rel="help"')
            with self.assertRaisesRegex(ValueError, 'JSON alternate'):
                render(self.data, {**self.pages, slug: Source(raw)}, self.resume)

    def test_malformed_release(self):
        for bad in (None, [], {}, {'facts': []}, {**self.data, 'version': 'stale'}):
            with self.assertRaises(ValueError):
                render(bad, self.pages, self.resume)
        data = deepcopy(self.data)
        data['facts'].append(data['facts'][0])
        data['version'] = 'public-' + digest(data['facts'])[:24]
        with self.assertRaisesRegex(ValueError, 'Duplicate evidence ID'):
            render(data, self.pages, self.resume)

    def test_wrong_claim_scope_even_after_regeneration(self):
        for key, field, wrong in [('platform', 'url', '/experience.html#walkxr'),
                                  ('sugar', 'url', '/projects.html#sugar'),
                                  ('reports', 'attribution', 'Another project'),
                                  ('aws', 'text', 'Roman operated production infrastructure on AWS.')]:
            with self.subTest(key=key):
                data = deepcopy(self.data)
                next(r for r in data['facts'] if r['id'] == key)[field] = wrong
                data['version'] = 'public-' + digest(data['facts'])[:24]
                with self.assertRaises(ValueError):
                    render(data, self.pages, self.resume)

    def test_missing_section_or_changed_public_copy(self):
        for page, old, new in [
            ('about', 'id="interests"', 'id="other"'),
            ('education', 'id="course-heading"', 'id="moved"'),
            ('index', 'class="hm-tag">OpenSCAP', 'class="hm-tag">Python'),
            ('index', 'mailto:didomizio214@gmail.com', 'mailto:another@example.org'),
            ('projects', 'Private · Research and design', 'Released'),
            ('certifications', 'Expires July 2029', 'Expires July 2030'),
            ('experience', 'OpenRouter', 'Other tool'),
        ]:
            with self.subTest(page=page, old=old):
                html = (ROOT / (page + '.html')).read_text()
                self.assertIn(old, html)
                with self.assertRaises(ValueError):
                    render(self.data, {**self.pages, page: Source(html.replace(old, new))}, self.resume)
        with self.assertRaises(ValueError):
            render(self.data, self.pages, self.resume.replace('scikit-learn', ''))

    def test_broken_index_links(self):
        for target in ('/index.html', 'https://example.org', ORIGIN + '/unknown.html',
                       ORIGIN + '/experience.html#unknown', ORIGIN + '/index.html#skills'):
            with self.assertRaises(ValueError):
                check_links(self.profile, f'- [Unknown]({target})', self.pages)
            broken = deepcopy(self.profile)
            broken['skills'][0]['evidenceUrls'] = [target]
            with self.assertRaises(ValueError):
                check_links(broken, self.index, self.pages)


if __name__ == '__main__':
    unittest.main()
