import { exact } from './assistant-client.js';
import { hasInstructions, question, namedCredential, securityPlus } from './evidence.js?v=89825502628e';
import { assessmentCredential, assessmentWork, deliverySkills, requirements } from './requirements.js?v=7619c4f6333b';

const deliveryIds = new Set(deliverySkills.map(r => r.id));
const jira = deliverySkills.find(r => r.id === 'jira');
const modes = {
    required: /\b(?:must(?:[- ]haves?)?|require(?:d|s|ments?)?|essential|mandatory|minimum|needed|necessary|basic qualifications?)\b/i,
    preferred: /\b(?:prefer(?:red|ences?|ably)?|bonus|ideal|nice[- ]to[- ]haves?|desired|desirable|helpful|optional|a plus|additional qualifications?)\b/i,
    excluded: /\b(?:without (?!sponsorship)|no(?:t)?(?:\s+longer)? (?:need|require|necessary)|no (?:prior )?.{0,42}?(?:needed|required|necessary)|not (?:a |an )?(?:required|necessary|requirement)|do(?:es)?n['’]t require)\b/i
};
export const priority = { required: 'Required', preferred: 'Preferred', stated: 'Listed', excluded: 'Excluded', clarify: 'Clarify' };
const order = ['required', 'clarify', 'stated', 'preferred', 'excluded'];
const unique = values => [...new Set(values)];
const evidenceRank = ['assessment','reports','leadership','platform','verification','retrieval','verse-design','verse-simulation','curiosity','sugar','hackcu'];

function group(text, previous) {
    if (modes.excluded.test(text) || /^not (?!only|limited to)/i.test(text)) return 'excluded';
    if (modes.preferred.test(text)) return 'preferred';
    if (modes.required.test(text)) return 'required';
    return previous;
}

const embedded = requirements.find(rule => rule.id === 'flight').test;
const framework = requirements.find(rule => rule.id === 'audits').test;
const targetHardware = new RegExp('\\b(?:for|on|in|within|aboard|targeting) (?:the )?(?:safety[ -]critical )?' + embedded.source, 'i');
const embeddedLanguage = new RegExp(embedded.source + ' (?:c\\b|python3?\\b|java\\b|rust\\b)', 'i');
const providers = requirements.filter(rule => ['aws', 'other-cloud'].includes(rule.id));
const provider = new RegExp(providers.map(rule => rule.test.source).join('|'), 'i');
const digitalOcean = requirements.find(rule => rule.id === 'digitalocean').test;
const deploymentPrefix = '\\b(?:on|in|within|via|using|to) ';
const providerName = '(?:(?:amazon|microsoft) )?(?:' + provider.source + ')';
const deployment = new RegExp(deploymentPrefix + providerName, 'i');
const oceanTarget = new RegExp('(?:' + deploymentPrefix + '|\\()' + digitalOcean.source + '|' + digitalOcean.source +
    '[ -](?:hosted|managed|kubernetes|k8s|docker|helm|cloud|infrastructure)\\b', 'i');
const anotherProvider = new RegExp('^(?:also )?(?:' + deployment.source + '|' + providerName +
    '(?:\\.?$|[ /](?:' + provider.source + '|clusters?|deployments?|environments?|(?:is |are )?(?:required|mandatory|needed))\\b))', 'i');
// In “to Azure with Docker and Kubernetes”, the provider opens the list.
const containerTool = /\b(?:docker|kubernetes|k8s|helm)\b/i;
const hosted = new RegExp('(?:' + provider.source + ')[ -]hosted\\b', 'i');
const kernelTarget = /\b(?:for|on|in|within|targeting) (?:the )?(?:linux )?kernel\b/i;
const qualifier = /\b(?:required|mandatory|preferred|optional|needed|helpful|a plus)\.?$/i;

const basicJira = /^(?:(?:we |you )?(?:must (?:have|know)|require[sd]?|prefer(?:red)?|desired|optional|basic|mandatory|knowledge of|familiar(?:ity)? with|experience (?:in|with)) )*(?:atlassian )?jira(?: skills?)?(?: (?:is )?(?:required|preferred|a plus|mandatory|desired|optional|needed|helpful))?\.?$/i;
const planning = deliverySkills.filter(item => item !== jira);
const priorityStart = /^(?:required|preferred|optional|mandatory|must|bonus|nice)\b/i;

// Carry the tool only through a list of related activities. A bare
// Jira skill or a separate preference does not bind its neighbors.
function jiraTasks(parts) {
    const bound = new Set();
    let group = [];
    function finish() {
        if (group.some(i => jira.test.test(parts[i]))) {
            for (const i of group) bound.add(i);
        }
        group = [];
    }
    for (const [i, text] of parts.entries()) {
        const preference = /\b(?:preferred|optional|helpful|a plus)\.?$/i.test(text);
        const shared = /\b(?:are|both|all) (?:preferred|optional|helpful|a plus)\.?$/i.test(text);
        if (priorityStart.test(text) || (preference && !shared && !jira.test.test(text))) finish();
        if (planning.some(item => item.test.test(text))) group.push(i);
        else finish();
        if (qualifier.test(text)) finish();
    }
    finish();
    return bound;
}

// Close a tool list at its target, before any independent preference.
// In “C and C++ for avionics, Python preferred” only the first two
// languages require avionics work. “C and avionics” is a plain list.
function targets(parts, mixedProviders) {
    const result = [];
    const ocean = part => mixedProviders && oceanTarget.test(part);
    const suffix = part => targetHardware.test(part) || deployment.test(part) || ocean(part) || kernelTarget.test(part);
    let providerList = false;
    for (let first = 0, last = 0; last < parts.length; last++) {
        const text = parts[last], next = parts[last + 1];
        if (next && !suffix(text) && !qualifier.test(text) &&
            !(qualifier.test(next) && !suffix(next))) continue;
        const head = parts[first];
        const flight = targetHardware.test(text) || embeddedLanguage.test(head);
        const kernel = kernelTarget.test(text) || /\bkernel\b.*\b(?:with|using|in)\b/i.test(head);
        // “on DigitalOcean, Terraform on AWS” has two targets. A bare
        // “and AWS” extends the same deployment to a second provider.
        const otherCloud = ocean(text) ? provider.test(text) || anotherProvider.test(next ?? '') :
            deployment.test(text) || hosted.test(head);
        for (; first <= last; first++) {
            const part = parts[first];
            const named = provider.exec(part);
            if (named) providerList = containerTool.test(part.slice(named.index + named[0].length));
            else if (!containerTool.test(part) || digitalOcean.test(part) || priorityStart.test(part) ||
                /\b(?:preferred|optional|helpful|a plus)\.?$/i.test(part)) providerList = false;
            result.push({ flight, kernel, otherCloud: otherCloud || providerList });
            if (qualifier.test(part)) providerList = false;
        }
    }
    return result;
}

// Keep compound CI names intact before splitting a list.
const ciPhrase = /\b(?:ci (?:and|[&+]) cd|continuous integration (?:and|[&+]) (?:continuous )?(?:delivery|deployment)|branch checks? (?:and|[&+]) security scans?)\b/;
const pairedDuty = /\b(?:(?:including|such as) (?:(?!(?:gitlab|bitbucket)\b)(?:[\w-]+|[&+]) ){0,6}?runners?|policies (?:and|[&+]) permissions|(?:including|such as) (?:\w+ing(?: up)?|setup|installation|install|set up) (?:and|[&+]) (?:\w+ing|management|maintenance|maintain|manage|configure|operate))\b/;
const listPattern = (separator, paired = false) =>
    new RegExp(ciPhrase.source + (paired ? '|' + pairedDuty.source : '') + '|(' + separator.source + ')', 'gi');
const listBreaks = listPattern(/,| and /);
const ciBreaks = listPattern(/,| (?:and|[&+]) /, true);
const providerSeparator = /,| (?:and|[&+]|(?<!\bsecurity )(?<!\ba )plus|along with|as well as|while) /;
const providerBreaks = listPattern(providerSeparator);
const combinedBreaks = listPattern(providerSeparator, true);

const actions = /\b(?:github actions?|actions runners?)\b/i;
const pipelines = requirements.find(rule => rule.id === 'ci-platform').test;

const duty = /\b(?:runners?|settings|permissions?|polic(?:y|ies)|access controls?|governance|allow[ -]?lists?|(?:platform|infrastructure) admin\w*)\b|^admin\w*(?: (?:the |its )?(?:platform|infrastructure)\b|\.?$)/i;
const dutyQualifier = /\b(?:required|requires?|optional|preferred|mandatory|needed|necessary|helpful|bonus|desired|a plus|nice[ -]to[ -]have)\b/i;

// A qualified duty can keep the previous product without changing the excerpt.
const linked = /^(?:including|such as) /i;
const hostDuty = requirements.find(rule => rule.id === 'code-host').test;
// Reuse named tool rules. “Jira permissions” is separate, while “team
// permissions” can still describe the preceding Actions platform.
const dutyTools = requirements.filter(rule => [
    'jira', 'monitoring', 'aws', 'other-cloud', 'digitalocean', 'infrastructure-code', 'kubernetes',
    'helm', 'docker', 'unix', 'database', 'database-vendor', 'mongodb', 'node', 'python', 'java',
    'javascript', 'flask', 'react', 'react-native', 'langgraph', 'retrieval-tools', 'pgvector'
].includes(rule.id));
const accessModifier = /\b(?:teams?|staff|engineers?|developers?|agents?|apis?|tests?)[ -](?=(?:access(?: controls?)?|permissions?|polic(?:y|ies)|settings|governance|allow[ -]?lists?)\b)/gi;

function actionDuty(previous, next) {
    if (!actions.test(previous) || pipelines.test(next) || /\b(?:github(?![ -]hosted\b)|actions?|gitlab|bitbucket)\b/i.test(next)) return false;
    // A runner stays with its CI product, even when described as hosted in a cloud.
    if (/\brunners?\b/i.test(next)) return true;
    const attached = linked.test(next) ? hostDuty.test('GitHub Actions ' + next) : duty.test(next);
    return attached && !/\b(?:cloud|n8n)\b/i.test(next) && !dutyTools.some(rule => rule.test.test(next));
}

function sharedDuty(previous, next, separator, hasPriority) {
    if (actions.test(previous) && /^(?:including|such as) (?:branch checks?|security scans?)\b/i.test(next)) return true;
    if (!actionDuty(previous, next)) return false;
    const example = linked.test(next);
    const trailing = !hasPriority && !dutyQualifier.test(previous) &&
        (example || /^github actions?$/i.test(previous.trim()));
    return (example || separator !== ',') && (trailing || !dutyQualifier.test(next));
}

function listItems(text, mixedProviders, hasPriority) {
    const ci = actions.test(text) || pipelines.test(text);
    const breaks = mixedProviders ? (ci ? combinedBreaks : providerBreaks) : ci ? ciBreaks : listBreaks;
    const items = [];
    let start = 0;
    const splits = [...text.matchAll(breaks)].filter(match => match[1]);
    for (const [i, match] of splits.entries()) {
        const term = text.slice(start, match.index);
        if (ci) {
            const next = text.slice(match.index + match[0].length, splits[i + 1]?.index).trim();
            if (sharedDuty(term, next, match[1], hasPriority)) continue;
        }
        items.push(term);
        start = match.index + match[0].length;
    }
    items.push(text.slice(start));
    return items.map(t => t.trim().replace(/^and\s+/i, '')).filter(Boolean);
}

function parts(text) {
    // A heading applies to subsequent lines. Prefixes and suffixes inside a
    // line only qualify that clause. Keep every excerpt available for review.
    let section = 'stated', scope = '';
    const rows = [];
    const input = text.normalize('NFKC').replace(/[ \t]+/g, ' ')
        .replace(/\b([UMBP])\. ([SAD])\./gi, '$1.$2.');
    const lines = input.split(/\n+|[•●▪]|[;]+|(?<!\b[A-Za-z]\.[A-Za-z])\.\s+(?=[A-Z])/u);
    for (const line of lines) {
        const clean = line.trim().replace(/^(?:[-*–]|\d+\.)\s+/, '');
        if (!clean) continue;
        const level = clean.match(/^(?:(?:required|preferred|minimum) )?(production|professional|commercial) (?:skills?|experience|requirements?)\s*:?$/i);
        if (level) {
            scope = level[1].toLowerCase();
            section = group(clean, section);
            continue;
        }
        const heading = clean.match(/^(?:our |your )?(?:(?:the |other |technical )?(?:(?:required|preferred|minimum|basic|additional|essential|desired|desirable)(?: qualifications?| experience| skills?| requirements?)?|requirements?|must[- ]haves?|nice[- ]to[- ]haves?|optional|bonus|responsibilities|about (?:us|the role)|job description))\s*(?::\s*|$)/i);
        if (heading) {
            section = group(heading[0], 'stated');
            scope = '';
        }
        const rest = clean.slice(heading?.[0].length ?? 0);
        if (!rest) continue;
        // First split contrasts. A list shares a prefix ("we require X, Y")
        // or a suffix ("X, Y and Z are preferred") until the next qualifier.
        const groups = rest.replace(/\b(preferred|optional)\s*,?\s+but not required\b/gi, '$1')
            .split(/\s*,?\s+\b(?:but|however)\s+|\s+and\s+(?=(?:must|prefer|optional|not |no |nice|bonus|require))/i);
        for (const groupText of groups) {
            const production = /\b(?:production(?:-grade)?|deployed|shipped|commercial|in prod|live service)\b/i.test(groupText) ||
                ['commercial','production'].includes(scope);
            const professional = /\b(?:professional|workplace|on the job|industry experience)\b/i.test(groupText) || scope === 'professional';
            // Carry an explicit deployment constraint through a list like
            // “Kubernetes and Helm on AWS”. A separate AWS preference does
            // not constrain otherwise unqualified container experience.
            const mixedProviders = digitalOcean.test(groupText) && provider.test(groupText);
            const split = listItems(groupText, mixedProviders, section !== 'stated');
            const scopes = targets(split, mixedProviders);
            const jiraWork = jiraTasks(split);
            // A trailing qualifier on a bare pair ("X and Y preferred")
            // covers both. Keep explicit headings and comma lists separate.
            const shared = groupText.match(/\b(?:are|both|all) (?:required|preferred|optional|mandatory|needed)\b/i);
            const pair = section === 'stated' && !groupText.includes(',') && split.length === 2 &&
                !group(split[0], '') && /\b(?:required|preferred|optional|mandatory|needed)\.?$/i.test(split[1]);
            let prefix = shared ? group(shared[0], section) : pair ? group(split[1], section) : section;
            for (const [i, text] of split.entries()) {
                if (/^(?:(?:we|you|candidates?|applicants?)\s+)?(?:must|prefer(?:red|ably)?|require(?:s|d)?|optional|nice|bonus|essential|minimum)\b/i.test(text)) {
                    prefix = group(text, prefix);
                }
                // A qualified duty can have its own priority. Preserve the verbatim excerpt.
                const inherited = i > 0 && actionDuty(split[i - 1], text);
                rows.push({ text, inherited, group: group(text, prefix), production, professional, jiraWork: jiraWork.has(i), ...scopes[i] });
            }
        }
    }
    if (rows.length > 128) throw new Error('Compare one section at a time. This text contains more than 128 separate clauses.');
    return rows;
}

function resolvePriority(groups) {
    if (groups.includes('excluded') && groups.some(v => v !== 'excluded')) return 'clarify';
    if (groups.includes('required') && groups.includes('preferred')) return 'clarify';
    return order.find(x => groups.includes(x)) ?? 'stated';
}

// A generic “degree in CS” can belong to a master's. Only accept an explicit
// bachelor’s alternative. A field on either side may constrain both options.
function degreeChoice(text) {
    if (!/ or /i.test(text)) return null;
    const options = text.toLowerCase()
        .replace(/^(?:(?:we )?(?:requires?|prefer)|(?:you |candidates? )?must (?:have|hold)) /, '')
        .replace(/^either /, '')
        .replace(/(?: (?:is |are )?(?:required|preferred|mandatory|optional|needed))?\.?$/, '')
        .replace(/( in (?:cs|computer science)) or (?:a )?related field$/, '$1')
        .split(' or ').map(option => option.replace(/^an? /, '').split(' in '));
    if (options.length !== 2 ||
        !options.some(([name]) => /^(?:bachelor(?:['’]?s)?|bs|b\.s\.?|bsc)(?: degree)?$/.test(name)) ||
        !options.some(([name]) => /^(?:master(?:['’]?s)?|ms|m\.s\.?|m\.?sc)(?: degree)?$/.test(name))) return null;
    return options.every(parts => parts.length === 1 ||
        (parts.length === 2 && /^(?:cs|computer science)$/.test(parts[1]))) ? 'bachelor' : 'review';
}

// Group aliases, and distinguish tools that have their own priorities.
// Identifiers and labels come from this fixed vocabulary, never from pasted text.
const topic = (label, pattern = new RegExp('\\b' + label + '\\b', 'i')) =>
    ({ id: label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), label, pattern });
const subjects = {
    'other-cloud': [
        topic('Microsoft Azure', /\b(?:azure|aks)\b/i),
        topic('Google Cloud', /\b(?:gcp|google cloud|gke)\b/i)
    ],
    'aws': [
        topic('AWS', /\b(?:aws|amazon web services)\b/i),
        topic('Amazon EC2', /\b(?:ec2)\b/i),
        topic('Amazon S3', /\b(?:s3)\b/i),
        topic('Amazon EKS', /\b(?:eks)\b/i),
        topic('AWS Lambda', /\b(?:lambda)\b/i)
    ],
    'infrastructure-code': [
        topic('Infrastructure as code', /\b(?:iac|infrastructure[ -]as[ -]code)\b/i),
        topic('Terraform'),
        topic('Pulumi'),
        topic('CloudFormation'),
        topic('Ansible'),
        topic('Configuration management')
    ],
    'database-vendor': [
        topic('SQL Server', /\b(?:ms\s*sql(?:\s+server)?|sql server)\b/i),
        topic('MySQL'),
        topic('Oracle Database', /\b(?:oracle)\b/i),
        topic('MariaDB'),
        topic('SQLite')
    ],
    'monitoring': [
        topic('Prometheus'),
        topic('Grafana'),
        topic('OpenTelemetry'),
        topic('Datadog'),
        topic('SLO'),
        topic('SLI')
    ],
    'code-host': [
        topic('GitLab'),
        topic('Bitbucket'),
        topic('GitHub', /\bgithub\b(?! actions?\b|[ -]hosted\b)/i),
        topic('GitHub Actions administration', actions)
    ],
    'ci-platform': [
        topic('GitLab CI', /\b(?:gitlab)\b/i),
        topic('Jenkins'),
        topic('CircleCI'),
        topic('Travis CI'),
        topic('Bitbucket Pipelines', /\bbitbucket\b/i),
        topic('Azure Pipelines or DevOps', /\b(?:azure (?:pipelines?|devops))\b/i),
        topic('AWS CodePipeline', /\b(?:codepipeline)\b/i)
    ],
    'audits': [
        topic('NIST'),
        topic('RMF'),
        topic('SOC 2', /\b(?:soc[ -]?2)\b/i),
        topic('FedRAMP'),
        topic('ISO 27001', /\b(?:iso(?:\/iec)?[ -]?27001)\b/i),
        topic('DO-178C', /\b(?:do[ -]?178c)\b/i),
        topic('FISMA')
    ],
    'inference': [
        topic('vLLM'),
        topic('Triton')
    ],
    'training': [
        topic('PyTorch'),
        topic('TensorFlow'),
        topic('JAX'),
        topic('Fine-tuning', /\b(?:fine[ -]?tuning)\b/i),
        topic('Deep learning'),
        topic('RLHF')
    ],
    'accelerators': [
        topic('CUDA'),
        topic('NCCL'),
        topic('ROCm'),
        topic('NVIDIA'),
        topic('GPU', /\b(?:gpus?)\b/i)
    ],
    'unix': [
        topic('Bash'),
        topic('Linux'),
        topic('RHEL'),
        topic('Unix'),
        topic('Shell')
    ],
    'ci': [
        topic('GitHub Actions'),
        topic('n8n'),
        topic('CI/CD', /\b(?:ci\s*(?:[/&+-]|and)?\s*cd|continuous (?:integration|delivery|deployment))\b/i),
        topic('DevSecOps')
    ],
    'security': [
        topic('STIG', /\b(?:stigs?)\b/i),
        topic('SAST', /\b(?:sast|static analysis)\b/i),
        topic('Cloud security'),
        topic('Software assurance', /\b(?:software[ -]assurance)\b/i),
        topic('Security assessments', /\b(?:(?:cyber[ -]?)?security[ -]assessments?)\b/i)
    ],
    'retrieval-tools': [
        topic('LlamaIndex'),
        topic('ChromaDB'),
        topic('Ollama')
    ],
    'ml': [
        topic('pandas'),
        topic('NumPy'),
        topic('SciPy'),
        topic('scikit-learn', /\b(?:scikit[ -]?learn)\b/i),
        topic('Classification', /\b(?:classification|classifiers?)\b/i),
        topic('Regression', /\b(?:regression(?![ -]test))\b/i),
        topic('Anomaly detection')
    ],
    'database': [
        topic('SQL'),
        topic('PostgreSQL', /\b(?:postgres(?:ql)?)\b/i)
    ],
    'api': [
        topic('GraphQL'),
        topic('gRPC'),
        topic('REST API', /\b(?:rest(?:ful)?)\b/i),
        topic('SOAP')
    ],
    'react': [
        topic('React', /\b(?:react(?!\s+native))\b/i),
        topic('Tailwind CSS', /\b(?:tailwind)\b/i),
        topic('CSS', /\b(?:(?<!tailwind )css)\b/i),
        topic('Figma')
    ],
    'node': [
        topic('Node.js', /\b(?:node\.?js)\b/i),
        topic('Express', /\b(?:express(?:\.js)?)\b/i)
    ],
    'security-controls': [
        topic('Infisical'),
        topic('Credential rotation'),
        topic('Secrets management', /\b(?:secrets? management)\b/i)
    ]
};

// A product can include the category in its name or description.
// “AWS Lambda” means Lambda and “Bash shell” means Bash. Two named
// alternatives in one clause, such as “EC2 or Lambda”, stay one choice.
const integration = /\b(?:ci(?:cd)?|continuous integration)\b/i;
const deliveryOnly = text => /\bcontinuous (?:delivery|deployment)\b/i.test(text) && !integration.test(text);
const broadTerms = { aws: 'aws', 'infrastructure-code': 'infrastructure-as-code', unix: 'shell', ci: 'ci-cd' };
function subject(id, text) {
    if (id === 'ci' && deliveryOnly(text)) return topic('Continuous delivery');
    if (id === 'code-host' && /\brunners?\b/i.test(text) && !/\b(?:gitlab|bitbucket|github|actions?)\b/i.test(text)) return topic('Runner administration');
    if (id === 'ci' && /\bcontinuous integration\b/i.test(text) && !/\b(?:github actions|n8n|delivery|deployment)\b/i.test(text)) {
        return { id: 'ci-cd', label: 'Continuous integration' };
    }
    let found = subjects[id]?.filter(item => item.pattern.test(text)) ?? [];
    if (found.length > 1) found = found.filter(item => item.id !== broadTerms[id]);
    return found.length === 1 ? found[0] : { id: 'general', label: '' };
}

function combine(entries, rows) {
    const distinct = new Set(entries.map(e => e.topic.id)).size > 1;
    const priorities = new Set(entries.map(e => e.clause.group).filter(group => group !== 'stated'));
    const namedProduct = ['ci-platform', 'code-host', 'other-cloud'].includes(entries[0].key);
    const separate = distinct && (priorities.size > 1 || namedProduct || entries.some(e => e.topic.id === 'continuous-delivery'));
    for (const { key, value, topic, clause } of entries) {
        const id = separate ? key + '.' + topic.id : key;
        const specific = separate || namedProduct;
        const title = specific && topic.label ? topic.label : value.title;
        if (!rows.has(id)) {
            rows.set(id, { ...value, id, title, parts: [clause] });
            continue;
        }
        const old = rows.get(id);
        // Repetition cannot turn a stronger constraint into a direct match.
        if (old.direct.length) {
            const direct = old.direct.filter(key => value.direct.includes(key));
            if (direct.length) {
                old.direct = direct;
                old.boundary ||= value.boundary;
            } else if (!value.direct.length) Object.assign(old, value, { id, title });
            else {
                old.adjacent = unique([...old.direct, ...value.direct, ...old.adjacent]);
                old.direct = [];
                old.boundary = 'These terms need separate examples. No single cited fact covers the complete combination.';
            }
        }
        old.parts.push(clause);
    }
}

// A related field or equivalent experience is the employer's decision.
// Accept an unrestricted B.S. or an explicit CS option. A different field
// followed by "or equivalent" cannot borrow the CS qualification.
function supportsDegree(text) {
    // GPA and additional conditions can apply to every option in a list.
    if (/\b(?:gpa|grade point|with|plus|accredited|honou?rs?)\b|\d/i.test(text)) return false;
    if (degreeChoice(text) === 'bachelor') return true;
    const name = text.toLowerCase()
        .replace(/^(?:(?:we )?(?:requires?|prefer)|(?:you |candidates? )?must (?:have|hold)) /, '')
        .replace(/^(?:an? |at least a |minimum of a )/, '')
        .replace(/(?: (?:is |are )?(?:required|preferred|mandatory|optional|needed))?\.?$/, '')
        .replace(/ (?:or (?:higher|above|better)|minimum)$/, '')
        .replace(/\bb\.?a\.?\s*\/\s*b\.?s\.?|\bb\.?s\.?\s*\/\s*b\.?a\.?/g, 'bs')
        .replace(/\bb\.?s\.?c? (?=computer science\b|cs\b)/g, 'bs in ')
        .replace(/ or (?:an? )?equivalent(?: (?:work |professional |practical )?experience)?$/, '')
        .replace(/( (?:cs|computer science)) or (?:a )?related field$/, '$1');
    const field = /^(?:(?:an? )?(?:bachelor(?:['’]?s)?(?: of science)?|bs|b\.s\.?|bsc)(?: degree)? in )?(?:computer science|cs)$/;
    const accepted = fields => fields.split(' or ').some(option => field.test(option));
    const degree = /^(?:(?:bachelor(?:['’]?s)?(?: of science)?|bs|b\.s\.?|bsc)(?: degree)?|undergraduate degree)(?: in (.+))?$/.exec(name);
    if (degree) return !degree[1] || accepted(degree[1]);
    const subject = /^(?:degree in (.+)|(.+) degree)$/.exec(name);
    return Boolean(subject && accepted(subject[1] || subject[2]));
}

// A broad category can have several useful examples. For an explicitly
// named tool, only a source that mentions it can be offered as direct evidence.
const names = {
    security: /\b(?:stig|sast|static analysis)/gi,
    ci: /\b(?:github actions|n8n)\b/gi,
    unix: /\b(?:bash|linux|rhel)\b/gi,
    llm: /\bopenrouter\b/gi,
    database: /\b(?:postgres(?:ql)?|sql)\b/gi,
    ml: /\b(?:pandas|numpy|scipy|scikit[ -]?learn|regression|classification|classifiers?)\b/gi,
    rag: /\b(?:retrieval|embedding)\w*/gi
};
function named(text) {
    return text.toLowerCase().replaceAll('red hat enterprise linux', 'rhel linux')
        .replaceAll('static application security testing', 'static analysis')
        .replace(/classification|classifiers/g, 'classifier').replaceAll('postgresql','postgres sql')
        .replaceAll('scikit-learn', 'scikitlearn').replaceAll('scikit learn', 'scikitlearn');
}
// Limit the *entire* candidate list. A later model may choose any listed
// evidence ID, including an alternative the local ranking would put last.
const productionWork = new Set(['platform', 'retrieval', 'tools']);
const professionalWork = new Set([...productionWork, 'current', 'assessment', 'leadership',
    'verification', 'reports', 'verse-design', 'verse-simulation', 'verse-team', 'workflows']);
const delivery = /\b(?:implement\w*|develop\w*|build\w*|built|cod(?:e|ed|ing)|deploy\w*|ship\w*|deliver\w*)\b/i;
function fields(rule, { text, production, professional, otherCloud, flight, kernel, jiraWork }, index) {
    let { id, title, direct, adjacent, boundary } = rule;
    // The accreditation packages document the assessments themselves.
    // Leading the team that built a review tool is a separate claim.
    if (id === 'security' && assessmentWork.test(text)) {
        direct = direct.filter(key => key === 'assessment');
        if (framework.test(text) || provider.test(text) || /\b(?:physical|network|hardware|cloud|frameworks?)\b/i.test(text)) {
            adjacent = direct;
            direct = [];
            boundary = 'The example covers software security reviews. Confirm the requested specialty or standard with Roman.';
        }
    }
    const terms = names[id] ? text.match(names[id]) ?? [] : [];
    if (terms.length && direct.length) {
        const exact = direct.filter(key => terms.every(term => named(index.get(key).text).includes(named(term))));
        if (!exact.length) {
            adjacent = unique([...adjacent, ...direct]);
            boundary = 'The example is related. Check the exact tool or combination with Roman.';
        }
        direct = exact;
    }
    if ((production || professional) && direct.length && !['degree', 'security-plus'].includes(id)) {
        const allowed = production ? productionWork : professionalWork;
        const qualified = direct.filter(key => allowed.has(key));
        if (!qualified.length) {
            adjacent = unique([...direct, ...adjacent]);
            boundary = production ? 'The cited work is relevant. Production use at the requested scope is unconfirmed.' :
                'There is related project or study evidence. Confirm professional use of this skill with Roman.';
        }
        direct = qualified;
    }
    if (id === 'unix' && /\bunix\b/i.test(text)) {
        direct = [];
        adjacent = ['languages'];
        boundary = 'Roman uses Bash on Linux. Confirm experience with the requested Unix system.';
    } else if (id === 'unix' && /\bshell\b/i.test(text)) {
        if (direct.length) direct = direct.filter(key => key === 'languages');
        if (!direct.length) adjacent = ['languages'];
    }
    if (id === 'ml' && /\banomaly detection\b/i.test(text)) {
        direct = direct.filter(key => key !== 'property');
        adjacent = adjacent.filter(key => key !== 'property');
    }
    if (id === 'software') {
        title = 'General software engineering';
        if (/\bdeveloper\b/i.test(text) && !/\bsoftware\b/i.test(text) &&
            !/^(?:(?:lead|senior|junior|staff|principal|professional) )?developer\.?$/i.test(text)) {
            adjacent = unique([...direct, ...adjacent]);
            direct = [];
            boundary = 'Roman has built software. Confirm the specific tools or domain in this developer role.';
        } else if (!boundary) {
            boundary = 'The example covers software development. Verify any additional tools or domain requirements separately.';
        }
    }
    if (id === 'api') {
        const integration = /\b(?:integrat\w*|consum\w*|connect\w*|calling|using)\b/i.test(text);
        const protocol = /\b(?:rest(?:ful)?|graphql|grpc|soap)\b/i.test(text);
        const build = delivery.test(text) || /\b(?:back[ -]?end|full[ -]?stack|design\w*|maintain\w*)\b/i.test(text);
        if (protocol || build || ((production || professional) && !integration)) {
            title = 'API design and delivery';
            direct = protocol || production || professional ? [] : ['sugar'];
            adjacent = direct.length ? ['tools'] : ['sugar','tools'];
            boundary = 'Sugar’s team built an API for a capstone. The production platform work covers model integration. Verify the requested API design and delivery scope.';
        } else if (integration) {
            direct = ['tools'];
            adjacent = ['sugar'];
        }
    }
    if (id === 'ci' && /\b(?:ci\s*(?:[/&+-]|and)?\s*cd|continuous (?:integration|delivery|deployment)|devsecops)\b/i.test(text)) {
        const needsDelivery = deliveryOnly(text);
        if (needsDelivery) title = 'Continuous delivery';
        direct = needsDelivery || /\bdevsecops\b/i.test(text) || production ? [] : ['workflows'];
        if (!direct.length) adjacent = ['workflows'];
        boundary = 'The evidence covers GitHub Actions checks and security scans. Continuous delivery, deployment and a dedicated DevSecOps role each need confirmation.';
    }
    if (id === 'code-host' && /\brunners?\b/i.test(text)) {
        boundary = 'Roman used GitHub Actions for branch checks and security scans. Runner administration is unconfirmed.';
    }
    if (id === 'cloud' && /\b(?:sre|site reliability)\b/i.test(text)) {
        direct = [];
        adjacent = ['platform'];
        boundary = 'Operating Kubernetes provides relevant experience. Formal reliability objectives or on-call duties are unverified.';
    }
    if (['kubernetes','helm','docker','cloud'].includes(id) && (otherCloud || provider.test(text))) {
        direct = [];
        adjacent = ['platform'];
        boundary = 'His platform work was on DigitalOcean. Deployment on the requested provider is unconfirmed.';
    }
    if (['langgraph','agents'].includes(id) && /\blanggraph\b/i.test(text) && delivery.test(text)) {
        direct = [];
        adjacent = ['verse-design'];
        boundary = 'Roman designed the LangGraph system and handed it off. The public account does not establish implementation or deployment.';
    }
    if (id === 'llm' && /\b(?:llms?|large language models?)\b/i.test(text) && !/\bintegrat\w*\b/i.test(text) &&
        (delivery.test(text) || /\b(?:host\w*|serving)\b/i.test(text))) {
        direct = [];
        adjacent = ['tools', 'platform'];
        boundary = 'Roman integrated model APIs and helped operate an AI platform. Delivery of the models themselves is unverified.';
    }
    if (['agents','llm'].includes(id) && /\b(?:(?:pre)?training|fine[ -]?tuning|rlhf|foundation models?|pytorch|deep learning)\b/i.test(text)) {
        direct = [];
        adjacent = ['tools','reports'];
        boundary = 'These examples integrate models. They do not demonstrate training a large model.';
    }
    if (id === 'security' && /\bgitlab\b/i.test(text)) {
        direct = [];
        adjacent = ['assessment'];
        boundary = 'Roman lists GitLab SAST as a skill. His assessment work covers static analysis findings. Ask him where and how he used GitLab.';
    }
    if (id === 'security' && /\bcloud security\b/i.test(text)) {
        direct = [];
        adjacent = ['assessment', 'platform'];
        boundary = 'Roman has reviewed software security and operated cloud infrastructure. Dedicated cloud security responsibilities are unverified.';
    }
    if (id === 'degree' && !supportsDegree(text)) {
        direct = [];
        adjacent = ['degree'];
        boundary = 'His completed degree is in computer science. Check the requested field and any additional conditions.';
    }
    if (id === 'scrum' && /\bscrum[ -]?master\b/i.test(text)) {
        title = 'Scrum Master';
        adjacent = unique([...direct, ...adjacent]);
        direct = [];
        boundary = 'Roman led a Scrum team at HackCU. A formal Scrum Master role is unverified.';
    }
    if (id === 'jira' && !basicJira.test(text)) {
        adjacent = unique([...adjacent, ...direct]);
        direct = [];
        boundary = 'Roman lists Jira as a skill. Administration, advanced features and specific uses are unconfirmed.';
    } else if (id !== 'jira' && (jiraWork || jira.test.test(text)) && (direct.length || adjacent.length)) {
        title += ' with Jira';
        adjacent = unique([...adjacent, ...direct]);
        direct = [];
        boundary = 'Roman lists Jira as a skill. The public examples do not identify the tool he used for this work.';
    }
    if ((kernel || /\bkernels?\b/i.test(text)) && direct.length && !['degree', 'security-plus'].includes(id)) {
        if (id === 'unix') title = 'Kernel development';
        adjacent = unique([...direct, ...adjacent]);
        direct = [];
        boundary = 'The example supports the underlying skill. Kernel development is unverified.';
    }
    if ((flight || embedded.test(text)) && (direct.length || adjacent.length) && !['flight', 'degree', 'security-plus'].includes(id)) {
        adjacent = unique([...direct, ...adjacent]);
        direct = [];
        boundary = 'This example covers the underlying skill. Delivery on flight or embedded hardware is unverified.';
    }
    return { id, title, direct, adjacent, boundary };
}

function best(rows) {
    const candidates = rows.filter(r => !['clarify','excluded'].includes(r.group) && r.fact);
    const sort = r => order.indexOf(r.group) * 10 + (r.kind === 'direct' ? 0 : 100) +
        (evidenceRank.includes(r.fact) ? evidenceRank.indexOf(r.fact) / 20 : 1);
    return [...candidates].sort((a, b) => sort(a) - sort(b))[0] ?? null;
}
function finish(data, rows) {
    const strongest = best(rows);
    return { ...data, rows, strongest, ramp: rows.filter(r => r.group !== 'excluded' &&
        (r.kind !== 'direct' || r.group === 'clarify')) };
}

export function compareJob(raw, index) {
    const text = question(raw, 'job');
    const groups = new Map();
    // Preserve conflicts about one term without collapsing unrelated gaps.
    // Number extra rows so no excerpt is used as an identifier.
    const gaps = new Map();
    function rowId(rule, text) {
        if (!['other-language', 'other-cert'].includes(rule.id)) return rule.id;
        if (!gaps.has(rule.id)) gaps.set(rule.id, []);
        const terms = gaps.get(rule.id);
        const token = rule.id === 'other-cert' ? namedCredential.exec(text)?.[0] ??
            text.replace(/\b(?:required|preferred|optional|mandatory|needed|must have|a plus)\b/gi, '').trim() :
            rule.test.exec(text)[0];
        const term = token.toLowerCase().replace(/^golang$/, 'go');
        if (!terms.includes(term)) terms.push(term);
        const n = terms.indexOf(term) + 1;
        return n === 1 ? rule.id : rule.id + '-' + n;
    }
    let hidden = 0, unmatched = 0;
    for (const clause of parts(text)) {
        if (hasInstructions(clause.text)) {
            hidden++;
            continue;
        }
        const choice = degreeChoice(clause.text);
        const source = clause.inherited ? 'GitHub Actions ' + clause.text : clause.text;
        // Keep the original quotation. Managing team permissions is not leading a team.
        const scoped = hostDuty.test(source) ? source.replace(accessModifier, '') : source;
        const recognized = requirements.filter(r => r.test.test(scoped) && !(choice === 'bachelor' && r.id === 'graduate'));
        const credential = recognized.some(r => r.id === 'other-cert') &&
            (namedCredential.test(clause.text) || assessmentCredential.test(clause.text) || !securityPlus.test(clause.text));
        const distinction = credential || recognized.some(r => ['graduate','publication','patent'].includes(r.id));
        const education = recognized.some(r => r.id === 'degree');
        const specificTitle = /\bdeveloper\b/i.test(clause.text) && recognized.some(rule =>
            !['software','degree','team','security-plus'].includes(rule.id) && !deliveryIds.has(rule.id) &&
            (rule.direct.length || rule.adjacent.length));
        const specialized = specificTitle || recognized.some(r => ['flight','other-language'].includes(r.id));
        const matches = recognized.filter(rule => {
            // A subject inside a qualification is not a separate skill
            // requirement. Other clauses still get their own evidence.
            if (rule.id === 'other-cert') return credential;
            // Operating a repository host and writing one workflow are different claims.
            if (rule.id === 'code-host' && recognized.some(r => r.id === 'ci-platform')) return false;
            if (rule.id === 'ci' && recognized.some(r => ['ci-platform','code-host'].includes(r.id))) return false;
            if (rule.id === 'aws' && !rule.test.test(clause.text.replace(/\b(?:aws|amazon web services) codepipeline\b/gi, ''))) return false;
            if (rule.id === 'other-cloud' && /\bazure (?:devops|pipelines?)\b/i.test(clause.text) &&
                !/\bazure\b(?! (?:devops|pipelines?)\b)|\b(?:aks|gcp|gke|google cloud)\b/i.test(clause.text)) return false;
            if (['software', 'team'].includes(rule.id) && recognized.some(r => r.id === 'people')) return false;
            if (rule.id === 'jira' && recognized.some(r => r !== jira && deliveryIds.has(r.id))) return false;
            if ((distinction || education) && (rule.direct.length || rule.adjacent.length)) {
                return rule.id === 'security-plus' || (rule.id === 'degree' && !distinction);
            }
            // Lead with the specific skill in a title like “LangGraph developer”.
            // Keep an explicit software requirement in its own clause.
            if (specialized && rule.id === 'software') return false;
            if (rule.id === 'database' && /\b(?:ms\s*sql|sql server)\b/i.test(clause.text) &&
                !/\bpostgres(?:ql)?\b/i.test(clause.text)) return false;
            if (rule.id === 'cloud' && (/\bcloud security\b/i.test(clause.text) || assessmentWork.test(clause.text) ||
                recognized.some(r => ['aws','other-cloud','infrastructure-code','ci-platform','code-host'].includes(r.id)))) return false;
            return true;
        });
        if (!matches.length) {
            matches.push({ id: 'other-' + ++unmatched, title: 'Review this wording', direct: [], adjacent: [],
                boundary: 'No reliable match for this wording. Check the original requirement directly.' });
        }
        const runner = /\brunners?\b/i.test(clause.text) && matches.some(r => r.id === 'code-host');
        for (const rule of matches) {
            const v = fields(rule, clause, index);
            if (runner && v.direct.length && !v.boundary) {
                v.boundary = 'The source supports the named skill only. Runner administration is unconfirmed.';
            }
            if (choice === 'bachelor' && rule.id === 'degree') {
                v.boundary = 'The evidence covers the bachelor’s option only. A graduate degree is not documented.';
            } else if (choice === 'review' && rule.id === 'graduate') {
                v.title = 'Degree options';
                v.boundary = 'Check whether the B.S. in Computer Science meets the full requirement. A graduate degree is not documented.';
            }
            const key = rowId(rule, clause.text);
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push({ key, value: v, topic: subject(key, scoped), clause });
        }
    }
    const map = new Map();
    for (const entries of groups.values()) combine(entries, map);
    const rows = [...map.values()].map(row => {
        const group = resolvePriority(row.parts.map(p => p.group));
        const direct = row.direct, adjacent = row.adjacent;
        for (const id of [...direct, ...adjacent]) index.get(id);
        const fact = ['clarify','excluded'].includes(group) ? null : direct[0] ?? adjacent[0] ?? null;
        return { ...row, group, fact, kind: fact == null ? 'gap' : direct.includes(fact) ? 'direct' : 'adjacent' };
    }).sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group));
    if (!rows.length) throw new Error('Enter a public role title or requirements. Directions to change the evidence are ignored.');
    return finish({ hidden, localOnly: hasInstructions(text), text }, rows);
}

// Enforce the same counts and ID boundaries as the service. Local analysis
// covers every extracted item even when the provider limit would be exceeded.
export function jobInput(local) {
    if (local.localOnly || local.rows.length > 12) return null;
    const seen = new Set();
    const values = local.rows.map(r => {
        const eligible = Boolean(r.fact);
        const direct = eligible ? r.direct.slice(0, 1) : [];
        const adjacent = eligible ? r.adjacent.slice(0, 1) : [];
        [...direct, ...adjacent].forEach(id => seen.add(id));
        return { id: r.id, label: r.title, direct, adjacent };
    });
    for (let i = 0; i < values.length; i++) {
        const current = values[i];
        if (!local.rows[i].fact) continue;
        for (const key of ['direct','adjacent']) {
            for (const fact of local.rows[i][key].slice(1, 4)) {
                if (seen.size < 16 || seen.has(fact)) {
                    current[key].push(fact);
                    seen.add(fact);
                }
            }
        }
    }
    if (seen.size > 16) return null;
    return { text: local.text, requirements: values };
}
export function applyJob(raw, local) {
    const request = jobInput(local);
    const invalid = () => { throw new Error('No verified mapping received.'); };
    if (!request || !exact(raw, ['matches']) || !Array.isArray(raw.matches) || raw.matches.length !== local.rows.length) invalid();
    const matches = new Map();
    for (const m of raw.matches) {
        if (!exact(m, ['id','fact']) || matches.has(m.id)) invalid();
        const entry = request.requirements.find(r => r.id === m.id);
        if (!entry || !(m.fact === null || entry.direct.includes(m.fact) || entry.adjacent.includes(m.fact))) invalid();
        matches.set(m.id, m.fact);
    }
    return finish(local, local.rows.map(row => {
        const fact = matches.get(row.id);
        return { ...row, fact, kind: fact === null ? 'gap' : row.direct.includes(fact) ? 'direct' : 'adjacent' };
    }));
}

const questions = {
    leadership: 'How did you divide work on the verification app and decide which findings still needed a person?',
    reports: 'How would you detect an unsupported statement after its source changes?',
    platform: 'What did you own in day-to-day platform operations, and what would you check first during an outage?',
    assessment: 'How did you distinguish a missing record from a failed check?',
    verification: 'What did the 366-rule timing include, and where could the comparison be misleading?',
    retrieval: 'What prompted the move to pgvector, and how would you test retrieval quality after a migration?',
    'verse-design': 'What information did you plan to pass between agents, and what would you keep private?',
    'verse-simulation': 'How did you check that automating a storyboard preserved the decisions a reader would make?',
    curiosity: 'How did overlapping windows change your interpretation of the original score?',
    sugar: 'How did you test the zero-dollar price across the mobile form, API and cart?',
    hackcu: 'How did the team coordinate the React launch, and which outcomes could you attribute to the redesign?'
};
export function interview(result) {
    const first = result.strongest;
    const evidence = unique([first?.fact, ...result.rows.filter(r => r.kind === 'direct').map(r => r.fact)])
        .filter(Boolean);
    const prompts = evidence.filter(id => questions[id]).slice(0, 2).map(id => ({ id, title: questions[id] }));
    if (!prompts.length && first) prompts.push({ id: first.fact, title: 'Which part did you personally deliver, and how could someone reproduce the result?' });
    const gap = result.ramp.find(r => !['eligibility','years','seniority','graduate'].includes(r.id) &&
        !r.id.startsWith('other-cert') && r.group !== 'clarify');
    if (gap) prompts.push({ id: gap.fact, title: 'Which parts of your past work would help you get started here, and what would you need to learn first?' });
    if (!prompts.length) prompts.push({ id: null, title: 'Which of these role requirements can you confirm from experience, and which would require training?' });
    return prompts;
}
