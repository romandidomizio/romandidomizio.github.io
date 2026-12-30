"""Publish two static indexes of reviewed portfolio evidence. No network or client code."""
import argparse
from collections import Counter
from datetime import datetime
import json
import re
import subprocess
import sys

from claim_checks import (Audit, COLLEGE, EMAIL, NAME, Page, RESUME, ROLES,
                          ROOT, clean, pdf_text, period, risks, strings)
from evidence import digest

ORIGIN = 'https://romandidomizio.com'
SOCIAL = {'github': 'https://github.com/romandidomizio',
          'linkedin': 'https://www.linkedin.com/in/roman-di-domizio'}

# Explicit selection and order. Tags used for search in the local assistant are
# not skill claims. Each highlight below retains the reviewed wording and ID.
ROLES_INDEX = {
    'assurance': ('Boulder, CO', 'current assessment reports prototypes verification scan feedback leadership'),
    'internship': ('Boulder, CO', 'intern transition'),
    'weownnet': ('Denver, CO · Hybrid', 'platform tools retrieval workflows projection'),
    'walkxr': ('Berkeley, CA · Remote', 'verse-simulation verse-design verse-team'),
    'hackcu': ('Boulder, CO · Volunteer', 'hackcu'),
    'valet': ('Dallas, TX', 'valet'),
    'detailing': ('Frisco, TX', 'detailing'),
}
PROJECTS = {
    'sugar': ('Sugar', 'CU Boulder capstone tested with users'),
    'website': ('Personal website', 'Portfolio'),
    'local-ai': ('Local AI system', 'Private · Research and design'),
    'rangebook': ('Rangebook', 'Private · In progress'),
    'research': ('Security research', 'Private · In progress'),
    'tracker': ('Application tracker', 'Private · In progress'),
    'mancala': ('Mancala agents', 'Coursework'),
    'property': ('Property Predictor', 'Coursework'),
    'hike': ('Mountain Hike Planner', 'Coursework'),
    'love-letter': ('A Love Letter to Love Letter', 'Coursework'),
    'ufo': ('3D UFO Adventure', 'Coursework'),
    'dungeon': ('Dungeon Escape', 'Coursework'),
    'curiosity': ('Curiosity rover telemetry', '2025 course project on public data'),
}
PROJECT_DATES = {'sugar': ('September 2024', 'May 2025'), 'curiosity': ('November 2025', 'December 2025')}

# Match exact homepage labels to the specific work that supports them. A
# technology listed only in the skills summary gets no employer attribution.
EXAMPLES = {
    'Python': 'reports website mancala property love-letter curiosity', 'C++': 'dungeon', 'C': 'ufo',
    'SQL': 'languages coursework', 'Bash': 'languages', 'Multi-agent workflows': 'reports',
    'Shared memory': 'local-ai', 'RAG': 'retrieval', 'MCP': 'tools',
    'LlamaIndex': 'verse-design', 'ChromaDB': 'verse-design', 'Ollama': 'verse-design',
    'OpenRouter': 'tools', 'n8n': 'workflows', 'Docker': 'platform', 'Kubernetes': 'platform',
    'Helm': 'platform', 'Linux': 'leadership transition', 'DigitalOcean': 'platform',
    'PostgreSQL': 'retrieval love-letter', 'pgvector': 'retrieval', 'GitHub Actions': 'workflows',
    'Infisical': 'workflows', 'STIGs': 'assessment intern', 'Agile': 'sugar coursework',
    'Scrum': 'hackcu', 'Sprint planning': 'process verse-team',
    'User stories': 'verse-team', 'Acceptance criteria': 'verse-team process', 'scikit-learn': 'property curiosity',
}
LISTED = {'MySQL', 'Git', 'GitLab SAST', 'CI/CD', 'OpenSCAP', 'SRGs', 'CIS Benchmarks'}
RESUME_LIST = {'Jira', 'Requirements analysis'}


# Curated capabilities from the public evidence, separate from résumé keywords.
# The regular expression checks the cited wording. In particular, a platform
# estimate, design and team deliverable must keep their original context.
CONTEXT = {
    'Software assurance': ('Cybersecurity', 'current assessment', 'Professional assessments',
                           r'assesses the security of satellite ground software'),
    'Cybersecurity assessments': ('Cybersecurity', 'assessment current', 'Professional assessments',
                                  r'accreditation packages'),
    'Static application security testing (SAST)': ('Cybersecurity', 'assessment', 'Review of findings',
                                                   r'static application security testing \(SAST\) findings'),
    'Security review automation': ('Cybersecurity', 'current verification scan', 'Individual and team results',
                                   r'Python and AI tools to automate'),
    'Scan comparison': ('Cybersecurity', 'scan', 'Professional work', r'compare two scans'),
    'Assessment report automation': ('AI Automation', 'reports', 'Professional work before peer review',
                                    r'AI agents draft, verify and revise'),
    'Multi-agent system design': ('AI Automation', 'verse-design reports', 'Design handoff and report pipeline',
                                  r'designed a multi-agent system'),
    'LangGraph': ('AI Automation', 'verse-design', 'Design handoff', r'LangGraph'),
    'Automated testing': ('AI Automation', 'verse-simulation', 'Storyboard simulation', r'automated storyboard tests'),
    'Braintrust': ('Infrastructure', 'retrieval', 'Platform monitoring', r'monitored models with Braintrust'),
    'API integration': ('Infrastructure', 'tools', 'Platform engineering', r'integrated model APIs'),
    'vLLM': ('Infrastructure', 'projection', 'Proposed migration and estimates', r'vLLM'),
    'React': ('Web development', 'hackcu', 'Volunteer team launch', r'React and Tailwind CSS'),
    'Tailwind CSS': ('Web development', 'hackcu', 'Volunteer team launch', r'Tailwind CSS'),
    'React Native': ('App development', 'sugar', 'Capstone team technical lead', r'React Native'),
    'Figma': ('Product design', 'sugar hackcu', 'Team projects', r'Figma'),
    'Flask': ('Web development', 'love-letter', 'Shared coursework', r'Flask'),
    'JavaScript': ('Programming', 'love-letter', 'Shared coursework', r'JavaScript'),
    'Java': ('Programming', 'hike', 'Shared coursework', r'Java classes'),
    'OpenGL': ('Programming', 'ufo', 'Coursework', r'OpenGL'),
    'GDB': ('Programming', 'dungeon', 'Coursework', r'GDB'),
    'pandas': ('Machine learning', 'property curiosity', 'Coursework', r'pandas'),
    'NumPy': ('Machine learning', 'curiosity', 'Coursework', r'NumPy'),
    'SciPy': ('Machine learning', 'curiosity', 'Coursework', r'SciPy'),
    'Regression modeling': ('Machine learning', 'property', 'Coursework', r'trained Python regression models'),
    'Classification': ('Machine learning', 'curiosity', 'Coursework', r'compared four classifiers'),
    'Team leadership': ('Project Management', 'leadership intern hackcu sugar', 'Professional and project teams',
                        r'one of his three projects'),
    'Product planning': ('Project Management', 'feedback verse-team', 'Professional work', r'prioritize features'),
}


# When source material establishes only team-level use, keep the item
# attached to the project rather than naming it as an individual skill.
EVIDENCE_USE = {
    'Python': 'Professional work and projects',
    'C++': 'Coursework', 'C': 'Coursework', 'SQL': 'Skills summary and coursework',
    'Bash': 'Skills summary', 'Multi-agent workflows': 'Professional work',
    'Shared memory': 'Design', 'RAG': 'Production platform', 'MCP': 'Production platform',
    'LlamaIndex': 'Retrieval pipeline', 'ChromaDB': 'Retrieval pipeline', 'Ollama': 'Retrieval pipeline',
    'OpenRouter': 'Production platform', 'n8n': 'Workflow automation', 'Docker': 'Production platform',
    'Kubernetes': 'Production platform', 'Helm': 'Production platform',
    'Linux': 'Security reviews', 'DigitalOcean': 'Production platform',
    'PostgreSQL': 'Production platform and coursework', 'pgvector': 'Production platform',
    'GitHub Actions': 'Workflow automation', 'Infisical': 'Workflow automation',
    'STIGs': 'Professional assessments', 'Agile': 'Capstone and coursework',
    'Scrum': 'Volunteer team leadership', 'Sprint planning': 'Team leadership',
    'User stories': 'WalkXR roadmap', 'Acceptance criteria': 'WalkXR roadmap and skills summary',
    'scikit-learn': 'Coursework',
}


def require(test, message):
    if not test:
        raise ValueError(message)


class Source(Page):
    """Read named fields only, in addition to the scoped text used by claim_checks."""
    def __init__(self, html):
        self.ids = Counter()
        self.contact = set()
        self.main_links = set()
        self.skills = []
        self.courses = []
        self.canonical = []
        self.alternate = set()
        self.hidden_at = None
        self.readable = set()
        self.skill = False
        self.course_list = False
        super().__init__(html)

    def handle_starttag(self, tag, attrs):
        super().handle_starttag(tag, attrs)
        a = dict(attrs)
        if self.hidden_at is None and tag not in self.VOID and (
                'hidden' in a or 'inert' in a or a.get('aria-hidden') == 'true' or
                tag in ('template', 'script', 'style', 'dialog') or (tag == 'details' and 'open' not in a)):
            self.hidden_at = len(self.stack)
        if tag == 'link' and a.get('rel') == 'alternate':
            self.alternate.add((a.get('type'), a.get('href')))
        if 'id' in a:
            self.ids[a['id']] += 1
        if tag == 'a' and ('main', 'main') in self.stack:
            self.main_links.add(a.get('href'))
            if self.hidden_at is None:
                self.readable.add(a.get('href'))
        if tag == 'a' and ('section', 'contact') in self.stack:
            self.contact.add(a.get('href'))
        if tag == 'link' and a.get('rel') == 'canonical':
            self.canonical.append(a.get('href'))
        if tag == 'dl' and ('main', 'main') in self.stack:
            self.course_list = 'hm-courses' in a.get('class', '').split()
        self.skill = ('section', 'skills') in self.stack and 'hm-tag' in a.get('class', '').split()

    def handle_data(self, text):
        super().handle_data(text)
        if self.skill and text.strip():
            require(self.headings['skills'], 'Missing skills section heading')
            self.skills.append((self.headings['skills'][-1], text.strip()))
        if self.course_list and self.stack[-1][0] == 'dt' and text.strip():
            self.courses.append(text.strip())

    def handle_endtag(self, tag):
        super().handle_endtag(tag)
        if self.hidden_at is not None and len(self.stack) < self.hidden_at:
            self.hidden_at = None
        self.skill = False
        if tag == 'dl':
            self.course_list = False


def addresses(obj):
    if isinstance(obj, dict):
        for key, value in obj.items():
            if key in SOCIAL or key.lower().endswith(('url', 'urls')):
                yield from strings(value)
            else:
                yield from addresses(value)
    elif isinstance(obj, list):
        for entry in obj:
            yield from addresses(entry)


def check_links(profile, index, pages):
    urls = set(addresses(profile))
    urls.update(re.findall(r'\]\(([^)]+)\)', index))
    for url in sorted(urls):
        if url in SOCIAL.values() or url in (ORIGIN + '/' + RESUME, ORIGIN + '/profile.json',
                                             ORIGIN + '/data/evidence.json'):
            continue
        path, _, anchor = url.partition('#')
        require(url.startswith(ORIGIN + '/'), f'Unexpected domain {url}')
        page = pages.get(path.removeprefix(ORIGIN + '/').removesuffix('.html') or 'index')
        require(page and page.canonical == [path], f'Unknown or noncanonical link {url}')
        require(not anchor or page.ids[anchor] == 1, f'Missing or duplicate anchor {url}')


# For concepts, match the specific activity in each cited section. Other names
# (tools and languages) must occur literally in each source and its fact.
ACTIVITIES = {
    'Software assurance': ('satellite ground software', 'accreditation packages'),
    'Cybersecurity assessments': ('accreditation packages', 'satellite ground software'),
    'Security review automation': ('automate', '366', 'parallel'),
    'Scan comparison': ('scans?',),
    'Assessment report automation': (r'agents draft, verify',),
    'Multi-agent system design': ('multi-agent system', 'agents'),
    'Automated testing': ('automated storyboard',),
    'API integration': ('integrated model APIs',),
    'Regression modeling': ('regression models',),
    'Classification': (r'(?:logistic regression|classifiers)',),
    'Team leadership': (r'leads?', 'led', 'led', 'led'),
    'Product planning': ('prioritize', 'roadmap'),
}


def check_capability(name, keys, pages, facts):
    terms = ACTIVITIES.get(name, (re.escape(name),) * len(keys))
    for key, term in zip(keys, terms, strict=True):
        claim = facts[key]
        path, _, anchor = claim['url'][1:].partition('#')
        page = pages[path.removesuffix('.html') or 'index']
        pattern = re.compile(r'(?<![\w+])' + term + r'(?![\w+])', re.I)
        require(pattern.search(claim['text']) and pattern.search(page.text(anchor or 'main')),
                f'Review {name} in {key} and its source')


def skill_index(pages, resume, facts):
    tags = [*pages['index'].skills, ('Machine learning', 'scikit-learn')]  # Listed in the PDF.
    expected = EXAMPLES.keys() | LISTED | RESUME_LIST | {'AWS'}
    names = [name for _, name in tags]
    require(set(names) == expected and len(names) == len(expected),
            f'Review duplicate or changed skills {sorted(expected ^ set(names))}')
    require({category for category, _ in pages['index'].skills} ==
            {'Programming', 'AI Automation', 'Infrastructure', 'DevSecOps', 'Project Management'},
            'Review skill categories')
    links = {key: item['url'] for key, item in facts.items()}
    links['coursework'] = '/education.html#course-heading'
    require(links['languages'] == '/#skills' and links['process'] == '/' + RESUME,
            'Review skills sources')
    require(EXAMPLES.keys() == EVIDENCE_USE.keys(), 'Check all skill contexts')
    require(not set(names) & CONTEXT.keys(), 'Review duplicate skill contexts')
    skills = []
    for name, (category, sources, scope, term) in CONTEXT.items():
        keys = sources.split()
        require(re.search(term, facts[keys[0]]['text'], re.I), f'Review evidence for {name}')
        check_capability(name, keys, pages, facts)
        urls = list(dict.fromkeys(ORIGIN + links[key] for key in keys))
        skills.append({'name': name, 'category': category, 'scope': scope,
                       'evidenceIds': keys, 'evidenceUrls': urls})
    for category, name in tags:
        if name == 'AWS':
            continue  # Separate study record, never an employment example.
        urls = []
        keys = EXAMPLES.get(name, 'process' if name in RESUME_LIST else '').split()
        for key in keys:
            path, _, anchor = links[key][1:].partition('#')
            if path == RESUME:
                source = resume
            else:
                page = pages[path.removesuffix('.html') or 'index']
                source = page.text('main' if key == 'coursework' else anchor or 'main')
            term = {'Multi-agent workflows': 'agents', 'STIGs': 'STIGs?'}.get(name, re.escape(name))
            if key == 'verse-team':
                if name == 'Sprint planning':
                    term = 'sprints'
                require(re.search(r'(?<![\w+])' + term + r'(?![\w+])', facts[key]['text'], re.I),
                        f'Review evidence for {name} in {key}')
            require(re.search(r'(?<![\w+])' + term + r'(?![\w+])', source, re.I),
                    f'Review evidence for {name} in {key}')
            urls.append(ORIGIN + links[key])
        # 'coursework' refers to the education page itself, not an assistant record.
        keys = [key for key in keys if key != 'coursework']
        skills.append({'name': name, 'category': category, 'scope': EVIDENCE_USE.get(name, 'Listed skill'),
                       'evidenceIds': keys, 'evidenceUrls': urls or [ORIGIN + '/#skills']})
    return skills


def month(value):
    return datetime.strptime(value, '%B %Y').strftime('%Y-%m') if value != 'present' else None


def independent_examples(pages, facts):
    """Keep the case that inspired a lab separate from the lab's own data."""
    registry = json.loads((ROOT / 'data/labs.json').read_text())
    groups = {row['id']: row for row in registry['directory']}
    examples = []
    # Keep responsibility in a single reviewed fact, even if several pages
    # link to the same work. The demonstration itself has a separate origin.
    context = {'verification': ['current', 'assessment', 'verification'], 'report': ['reports'],
               'inference': ['platform', 'projection'], 'memory': ['verse-design'],
               'simulation': ['verse-simulation'], 'sugar': ['sugar', 'price'], 'hardware': ['local-ai'],
               'pruning': ['mancala'], 'curiosity': ['curiosity', 'overlap']}
    for lab in registry['labs']:
        entry = lab['directory']
        group = groups[entry['group']]
        page = pages['labs']
        label = page.text(lab['id'])
        require(lab['route'] in page.main_links and group['url'] in page.main_links and all(
            clean(part) in label for part in [group['name'], group['subtitle'], lab['origin'], lab['execution'],
                                             lab['title'], entry['work'], *entry['skills']]),
            f"Review demonstration {lab['id']}")
        keys = context[lab['id']]
        source = {'sugar': '/sugar.html', 'curiosity': '/curiosity.html'}.get(lab['id'], group['url'])
        require(all(facts[key]['url'] == source for key in keys), f"Review source for {lab['id']}")
        examples.append({
            'name': lab['title'], 'url': ORIGIN + lab['route'].partition('?')[0],
            'contextUrl': ORIGIN + '/labs.html#' + lab['id'],
            'dataOrigin': lab['origin'], 'execution': lab['execution'],
            'relatedWork': {'name': group['name'], 'roleOrProject': group['subtitle'],
                            'url': ORIGIN + group['url'], 'skills': entry['skills'],
                            'evidenceIds': keys},
        })
    return {'scope': 'Independent portfolio demonstrations. Each example uses its own data and results.',
            'url': ORIGIN + '/labs.html', 'examples': examples}


def build(data, pages, resume):
    require(isinstance(data, dict) and isinstance(data.get('facts'), list) and data['facts'],
            'Expected a nonempty public evidence collection')
    require(data['version'] == 'public-' + digest(data['facts'])[:24], 'Stale evidence version')
    facts = {row['id']: row for row in data['facts']}
    require(len(facts) == len(data['facts']), 'Duplicate evidence ID')
    audit = Audit()
    audit.facts(facts)
    audit.roles(pages['experience'], resume, facts)
    require(not audit.errors, '\n'.join(audit.errors))
    home = pages['index']
    for slug in ('index', 'ask', 'about'):
        require({'/profile.json', '/llms.txt'} <= pages[slug].readable,
                f'Expected direct profile and guide links on {slug}')
    for slug in ('index', 'about'):
        require(('application/json', ORIGIN + '/profile.json') in pages[slug].alternate,
                f'Expected a JSON alternate for {slug}')
    require({*SOCIAL.values(), '/' + RESUME, 'mailto:' + EMAIL} <= home.contact and
            home.text('contact-email') == EMAIL and EMAIL in facts['contact']['text'],
            'Review public contact details')
    resume = clean(resume)
    require(all(s in resume for s in (NAME, EMAIL, 'scikit-learn', 'CompTIA Security+',
                                      'NASA Open Science 101', COLLEGE)), 'Review public résumé')
    require('satellite' in pages['experience'].text('assurance').lower()
            and 'Boulder, Colorado' in home.text('main')
            and re.search(r'stud\w+.{0,65}AWS', home.text('skills')), 'Review current work or study')

    def record(path, *keys):
        first = facts[keys[0]]
        for key in keys:
            item = facts[key]
            require(item['url'] == path and item['attribution'] == first['attribution'],
                    f'Review source and attribution for {key}')
        return {'url': ORIGIN + path, 'attribution': first['attribution'],
                'highlights': {key: facts[key]['text'] for key in keys}}

    roles = []
    for key, title, org, start, end, _ in ROLES:
        details, keys = ROLES_INDEX[key]
        require(details in pages['experience'].text(key), f'Review role details for {key}')
        location, _, qualifier = details.partition(' · ')
        qualifiers = {}
        if qualifier in ('Hybrid', 'Remote'):
            qualifiers['workMode'] = qualifier
        if qualifier == 'Volunteer':
            qualifiers['roleType'] = 'Volunteer'
        elif title.endswith(' Intern'):
            qualifiers['roleType'] = 'Internship'
        roles.append({'id': key, 'title': title, 'organization': org, 'location': location,
                      'startDate': month(start), 'endDate': month(end), 'current': end == 'present',
                      **qualifiers, **record('/experience.html#' + key, *keys.split())})

    projects = []
    for key, (name, stage) in PROJECTS.items():
        text = pages['projects'].text(key)
        path = '/projects.html#' + key
        require(name.casefold() in text.casefold(), f'Review project title for {key}')
        if stage.startswith('Private'):
            require(stage in text, f'Review stage for {key}')
        if stage == 'Coursework':
            require('course project' in text or path in pages['education'].main_links,
                    f'Review coursework for {key}')
        project = {'id': key, 'name': name, 'stage': stage}
        if key in PROJECT_DATES:
            start, end = PROJECT_DATES[key]
            require(re.search(period(start, end), text), f'Review dates for {key}')
            project.update(startDate=month(start), endDate=month(end))
        extra = {'sugar': 'price', 'curiosity': 'overlap'}.get(key)
        evidence = record(f'/{key}.html', key, extra) if extra else record(path, key)
        if key == 'sugar':
            stack = ['Node.js', 'Express', 'MongoDB']
            require('The team built its API with Node.js, Express and MongoDB' in evidence['highlights']['sugar'],
                    'Review Sugar team stack')
            require(all(name in pages['sugar'].text('main') for name in stack), 'Review Sugar API sources')
            project['teamApiTechnologies'] = stack
        projects.append({**project, **evidence})

    school = pages['education']
    certs = pages['certifications']
    degree = 'B.S. in Computer Science'
    require(all(item in school.text('degree') for item in (degree, COLLEGE, 'May 2025', 'GPA 3.36'))
            and school.courses, 'Review degree or coursework')
    require(all(item in certs.text('security-plus') for item in
                ('CompTIA Security+', 'Issued July 2026', 'Expires July 2029')), 'Review certification')
    provider = 'NASA Office of STEM Engagement'
    require(all(item in certs.text('open-science') for item in
                ('NASA Open Science 101', provider, 'Training', 'Completed May 2026')), 'Review training')
    return {
        'schemaVersion': '1.0', 'url': ORIGIN + '/profile.json',
        'name': NAME, 'location': 'Boulder, Colorado', 'summary': facts['current']['text'],
        'summaryEvidenceId': 'current',
        'contact': {'email': EMAIL, 'url': ORIGIN + '/#contact', **SOCIAL},
        'resumeUrl': ORIGIN + '/' + RESUME,
        'source': {'name': NAME + '’s public portfolio', 'url': ORIGIN + '/',
                   'evidenceUrl': ORIGIN + '/data/evidence.json', 'version': data['version'],
                   'latestEvidenceDate': max(row['date'] for row in facts.values())},
        'experience': roles,
        'skillsUrl': ORIGIN + '/#skills', 'skills': skill_index(pages, resume, facts),
        'studying': [{'name': 'AWS infrastructure design', **record('/#skills', 'aws')}],
        'education': [{'degree': degree, 'institution': COLLEGE, 'graduated': '2025-05', 'gpa': 3.36,
                       'courseExample': record('/education.html#course-heading', 'ai-course'),
                       'coursework': school.courses, **record('/education.html', 'degree')}],
        'certifications': [{'name': 'CompTIA Security+', 'issuer': 'CompTIA',
                            'issued': '2026-07', 'expires': '2029-07',
                            **record('/certifications.html#security-plus', 'security-plus')}],
        'training': [{'name': 'NASA Open Science 101', 'provider': provider, 'completed': '2026-05',
                      **record('/certifications.html#open-science', 'open-science')}],
        'projects': projects,
        'projectWorkflow': record('/projects.html#in-progress', 'assistants'),
        'interests': [record('/about.html#interests', 'interests'), record('/about.html#products', 'startups')],
        'graduatePlans': record('/education.html#plans', 'plans'),
        'independentDemos': independent_examples(pages, facts),
    }


def text_index(profile):
    # Use complete reviewed claims and carry their qualifications into the guide.
    def item(label, url, description=''):
        return f'- [{label}]({url})' + (f' {description}' if description else '')

    source = profile['source']
    contact = profile['contact']
    lines = [f'# {NAME}', '', '> ' + profile['summary'], '',
             '## Profile and contact', '',
             item('Engineering profile (JSON)', profile['url'], 'Roles, dates, skills, projects and sources.'),
             item('Skills', profile['skillsUrl'], 'Software assurance, AI automation and cloud infrastructure.'),
             item('Résumé (PDF)', profile['resumeUrl']),
             item('Contact', contact['url'], contact['email'] + ' · ' + profile['location']),
             item('GitHub', contact['github']), item('LinkedIn', contact['linkedin']), '',
             '## Experience', '']
    examples = {'assurance': ['assessment', 'reports', 'verification'], 'internship': ['intern'],
                'weownnet': ['platform', 'retrieval'], 'walkxr': ['verse-simulation', 'verse-design'],
                'hackcu': ['hackcu']}
    for role, (_, _, _, start, end, _) in zip(profile['experience'], ROLES, strict=True):
        body = [f'{start} to {end}.']
        body.extend(role['highlights'][key] for key in examples.get(role['id'], []))
        lines.append(item(role['organization'] + ' · ' + role['title'], role['url'], ' '.join(body)))

    degree = profile['education'][0]
    credential = profile['certifications'][0]
    training = profile['training'][0]
    sugar = next(pr for pr in profile['projects'] if pr['id'] == 'sugar')
    regression = next(pr for pr in profile['projects'] if pr['id'] == 'property')
    interests = profile['interests'][0]
    lines.extend(['', '## Education and credentials', '',
                  item(degree['degree'], degree['url'], degree['highlights']['degree']),
                  item(credential['name'], credential['url'], credential['highlights']['security-plus']),
                  item(training['name'], training['url'], training['highlights']['open-science']),
                  '', '## Projects and interests', '',
                  item('Project index', ORIGIN + '/projects.html', 'Current designs, a capstone and earlier coursework.'),
                  item('Sugar', sugar['url'], sugar['highlights']['sugar']),
                  item(regression['name'], regression['url'], regression['highlights']['property']),
                  item('Career interests', interests['url'], interests['highlights']['interests']),
                  '', '## Further reading', '',
                  item('Narrated overview and transcript', ORIGIN + '/film.html#transcript'),
                  item('Printable case studies', ORIGIN + '/portfolio.html'),
                  item('Labs by role and project', ORIGIN + '/labs.html',
                       'Independent examples use fictional records or public data. Their results apply to each demo.'),
                  item('Code and tests', ORIGIN + '/engineering.html'),
                  item('Public evidence index (JSON)', source['evidenceUrl'],
                       'Latest evidence date ' + source['latestEvidenceDate'] + '.')])
    return '\n'.join(lines) + '\n'


def render(data, pages, resume):
    profile = build(data, pages, resume)
    index = text_index(profile)
    check_links(profile, index, pages)
    for value in [*strings(profile), *index.splitlines()]:
        problems = list(risks(value))
        require(not problems, ' '.join(problems))
    return {'profile.json': json.dumps(profile, ensure_ascii=False, indent=2) + '\n', 'llms.txt': index}


def sources():
    files = 'index experience projects about education certifications sugar curiosity portfolio ask film labs engineering'
    files += ' verification report inference memory simulation playground capacity pruning telemetry'
    return (json.loads((ROOT / 'data/evidence.json').read_text()),
            {name: Source((ROOT / (name + '.html')).read_text()) for name in files.split()},
            pdf_text(ROOT / RESUME))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true', help='Compare without writing')
    args = parser.parse_args()
    # Validate the evidence release against the public pages and PDF before publishing.
    subprocess.run([sys.executable, '-B', str(ROOT / '_tools/evidence.py'), '--check'], check=True)
    for name, text in render(*sources()).items():
        path = ROOT / name
        require(not path.is_symlink(), f'Refusing symlink {name}')
        if path.is_file() and path.read_bytes() == text.encode():
            continue
        require(not args.check, f'Review sources and regenerate {name} with python3 _tools/public_profile.py')
        path.write_bytes(text.encode())
    print('Checked profile.json and llms.txt against public evidence.')


if __name__ == '__main__':
    try:
        main()
    except (KeyError, OSError, ValueError, subprocess.CalledProcessError) as error:
        raise SystemExit(f'Public profile: {error}') from error
