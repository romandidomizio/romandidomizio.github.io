"""Offline editorial regressions. The fixtures mutate in-memory copies only."""
from copy import deepcopy
import json
import re
import sys
import unittest

sys.dont_write_bytecode = True
from claim_checks import Audit, ROOT, RESUME, Page, pdf_links, pdf_text, risks, samples


class Claims(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.facts = {row['id']: row for row in json.loads((ROOT / 'data/evidence.json').read_text())['facts']}
        cls.pages = {p.stem: Page(p.read_text()) for p in ROOT.glob('*.html')}
        cls.pdf = pdf_text(ROOT / RESUME)

    def changed(self, key, text, message):
        facts = {**self.facts, key: dict(self.facts[key], text=text)}
        result = Audit()
        result.facts(facts)
        self.assertTrue(any(f'evidence/{key}:' in line and message in line for line in result.errors),
                        result.errors)

    def test_original_sources(self):
        result = Audit()
        result.pages(self.pages)
        result.facts(self.facts)
        result.roles(self.pages['experience'], self.pdf, self.facts)
        self.assertEqual([], result.errors)

    def test_role_links_survive_resume_export(self):
        source = Page((ROOT / '_tools/resume.html').read_text()).links
        links = pdf_links(ROOT / RESUME)
        result = Audit()
        result.resume_links(source, links)
        self.assertEqual(result.errors, [])
        self.assertIn('https://romandidomizio.com/experience.html#assurance', links)
        for edited in [[link for link in links if '#assurance' not in link], links + ['https://example.invalid/']]:
            result = Audit()
            result.resume_links(source, edited)
            self.assertTrue(any('annotation destinations' in error for error in result.errors))

    def test_printed_cases_track_public_copy(self):
        from portfolio import FEATURED, read_sheets

        packet = ROOT / 'downloads/Roman-Di-Domizio-Portfolio.pdf'
        rendered = pdf_text(packet)
        sheets = read_sheets()
        expected = [url for key in FEATURED for url in Page(sheets[key]).links]
        self.assertCountEqual(pdf_links(packet), expected)
        source = self.pages['portfolio']
        result = Audit()
        result.portfolio(source, rendered)
        self.assertEqual([], result.errors)
        for value in [rendered.replace('62%', '66%'), rendered.replace('366', '365'),
                      rendered.replace('4,000+', '4,000'),
                      rendered.replace('human review', 'automatic review'),
                      rendered.replace('LangGraph', 'LangChain'), rendered.split('\f', 1)[1],
                      rendered + rendered]:
            self.assertNotEqual(value, rendered)
            result = Audit()
            result.portfolio(source, value)
            self.assertTrue(result.errors)

    def test_cases_keep_scope(self):
        source = (ROOT / 'portfolio.html').read_text()
        for case, old, new in [
            ('assurance', 'I review satellite ground software', 'I use software'),
            ('assurance', '4,000+', '400+'),
            ('assurance', 'Aug 2026 to present', 'Mar 2026 to present'),
            ('platform', 'AI Platform Engineer', 'AI Platform Lead'),
            ('platform', 'Jul 2025 to Jun 2026', 'Jul 2025 to present'),
            ('walkxr', 'AI Project Management Intern', 'AI Project Manager'),
            ('walkxr', 'Mar to Jul 2025', 'Mar to Jul 2026'),
            ('walkxr', 'about 90%', '90%'),
            ('walkxr', 'With help from an AI engineering intern, I built', 'I alone built'),
            ('sugar', 'tested with users', 'launched'),
            ('hackcu', '58% that cycle', '58% because of my design'),
            ('rover', 'seven labeled windows from one event', 'seven independent events'),
            ('rover', 'at least 35', 'at most 35')
        ]:
            self.assertIn(old, source)
            pages = {**self.pages, 'portfolio': Page(source.replace(old, new))}
            result = Audit()
            result.pages(pages)
            self.assertTrue(any(f'portfolio#sheet-{case}:' in line for line in result.errors), result.errors)

    def test_projection_cannot_become_savings(self):
        self.changed('projection', 'I reduced server costs by 62% in the short term and 95% '
                     'over the longer term. The vLLM proposal included these estimates.', 'proposed estimates')

    def test_plans_cannot_become_production(self):
        self.changed('verse-design', 'I designed the retrieval layer and deployed LangGraph '
                     'in production at The Verse.', 'Distinguish designs')
        self.changed('local-ai', 'I shipped my local AI system to production.', 'Distinguish designs')

    def test_one_event_cannot_become_many_incidents(self):
        self.changed('forest', 'At 31 votes, all seven test windows identified seven separate '
                     'incidents with 87.5% precision and one false alert.', 'one event')

    def test_wrong_units_and_scopes(self):
        for key, old, new in [
            ('verification', '3 hours', '3 minutes'),
            ('verification', 'including human review', 'excluding human review'),
            ('scan', '50 minutes', '50 hours'),
            ('reports', 'before peer review', 'including peer review'),
            ('intern', 'three-person', 'six-person'),
            ('leadership', 'six-person', 'three-person'),
            ('verse-simulation', 'about 90%', '90%'),
            ('security-plus', 'July 2029', 'July 2031'),
            ('holdout', '22,612', '72,406'),
            ('assessment', '4,000+', '14,000+'),
            ('disagreement', '4,635', '14,635'),
            ('forest', '31 votes', '131 votes'),
        ]:
            with self.subTest(key=key, old=old):
                text = self.facts[key]['text']
                self.assertIn(old, text)
                self.changed(key, text.replace(old, new), 'Expected')

    def test_unverified_conclusions(self):
        for line in [
            'I operated production Kubernetes infrastructure on AWS.',
            'Our redesigned site boosted attendance by 58%.',
            'I completed 1,000 reviews per quarter.',
            'The full assessment takes about 2 hours.',
            'I found 4,000+ vulnerabilities.',
            'I have NASA Open Science 101 certification.',
            'The candidate has a security clearance.',
            'The candidate earned a master’s degree.',
            'The workflow found 36 independent physical failures.',
            'These were seven separate events, not one interval.',
            'The proposed migration cut costs 95%.',
            'I deployed the proposed vLLM migration.',
        ]:
            with self.subTest(line=line):
                self.assertTrue(list(risks(line)))
        self.assertFalse(list(risks('The seven windows are not seven independent incidents.')))

    def test_structured_claims_and_previews(self):
        page = deepcopy(self.pages['index'])
        person = next(node for doc in page.structured for node in doc['@graph']
                      if node.get('@type') == 'Person')
        person['jobTitle'] = 'Director'
        page.meta.append('I saved 95% on vLLM.')
        result = Audit()
        result.pages({**self.pages, 'index': page})
        for message in ['Person JSON-LD', 'proposed estimates']:
            self.assertTrue(any(message in e for e in result.errors), result.errors)

    def test_film_duration_narration_and_scope(self):
        film = deepcopy(self.pages['film'])
        node = next(node['mainEntity'] for doc in film.structured for node in doc['@graph']
                    if node.get('mainEntity', {}).get('@type') == 'VideoObject')
        node['duration'] = 'PT10M'
        node['transcript'] = node['transcript'].replace('including human review', 'unattended')
        film.parts['transcript'] = [film.text('transcript').replace('before peer review', 'after peer review')]
        result = Audit()
        result.pages({**self.pages, 'film': film})
        for message in ['VideoObject', 'film transcript', 'film narration']:
            self.assertTrue(any(message in line for line in result.errors), result.errors)

    def test_film_publication_is_independent_of_latest_site_build(self):
        film = deepcopy(self.pages['film'])
        node = next(node['mainEntity'] for doc in film.structured for node in doc['@graph']
                    if node.get('mainEntity', {}).get('@type') == 'VideoObject')
        self.assertEqual(node['uploadDate'], '2026-12-30T05:55:07Z')
        for changed in [None, '2026-12-30', '2026-12-31T05:55:07Z']:
            with self.subTest(changed=changed):
                if changed is None:
                    node.pop('uploadDate')
                else:
                    node['uploadDate'] = changed
                result = Audit()
                result.pages({**self.pages, 'film': film})
                self.assertTrue(any('film publication time' in err for err in result.errors), result.errors)

    def test_period_matches_role_and_resume(self):
        page = deepcopy(self.pages['experience'])
        page.parts['weownnet'] = [re.sub('2026', '2027', page.text('weownnet'))]
        page.headings['assurance'] = ['New title']
        page.parts['timeline#hackcu'] = ['August 2024 to March 2026 HackCU']
        result = Audit()
        result.roles(page, self.pdf, self.facts)
        self.assertTrue(any('experience#weownnet' in line for line in result.errors))
        self.assertTrue(any('experience#assurance' in line for line in result.errors))
        self.assertTrue(any('timeline#hackcu' in line for line in result.errors))

    def test_chart_values_and_units(self):
        source = self.pages['experience']
        result = Audit()
        result.charts(source)
        self.assertEqual([], result.errors)
        for label, key, bad in [
            ('verification', 'data-before', '50'),
            ('scan', 'data-after', '30'),
            ('verification', 'bars', ['30', '9']),
            ('scan', 'axes', [['0', '0', '50', '1'], ['0', '0', '30', '1']]),
            ('verification', 'hours', 'minutes'),
            ('scan', 'minutes', 'hours'),
        ]:
            with self.subTest(label=label, field=key):
                page = deepcopy(source)
                chart = next(c for c in page.comparisons if c['data-comparison'] == label)
                if key in ('hours', 'minutes'):
                    page.parts[chart['id']] = [page.text(chart['id']).replace(key, bad)]
                else:
                    chart[key] = bad
                check = Audit()
                check.charts(page)
                self.assertTrue(any('chart/' + label in line for line in check.errors), check.errors)

    def test_pdf_text_drift(self):
        result = Audit()
        changed = self.pdf.replace('May 2025', 'April 2025')
        result.resume(Page((ROOT / '_tools/resume.html').read_text()).text(), changed)
        self.assertTrue(any('Text differs' in error for error in result.errors))

    def test_channel_counts_and_random_baseline(self):
        results = json.loads((ROOT / 'data/research/results.json').read_text())
        check = Audit()
        check.research(results)
        self.assertEqual([], check.errors)
        runs = {e['id']: e for e in results['experiments']}
        runs['published']['channels'][0]['metrics']['workflow']['eligible'] += 1
        runs['supervised']['overall']['dummy']['falseEpisodes'] = 689
        check.research(results)
        for origin in ['published/workflow', 'supervised/dummy']:
            self.assertTrue(any(origin in e for e in check.errors), check.errors)

    def test_wrong_export_provenance_or_status(self):
        artifacts = samples()
        original = Audit()
        original.exports(artifacts)
        self.assertEqual([], original.errors)
        artifacts['traces']['verification']['origin'] = 'Company scan'
        artifacts['117']['evidence']['route'] = 'review'
        del artifacts['assessment']['provenance']['execution']
        del artifacts['memory']['origin']
        result = Audit()
        result.exports(artifacts)
        for message in ['verification trace', 'cutoff 117', 'assessment:', 'memory:']:
            self.assertTrue(any(message in line for line in result.errors), result.errors)


if __name__ == '__main__':
    unittest.main(verbosity=2)
