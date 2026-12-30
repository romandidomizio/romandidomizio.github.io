import { release, factIds } from './evidence-version.js';
import { exact } from './assistant-client.js';
import { loadJSON } from './lab-ui.js';

export async function loadEvidence(signal) {
    return evidenceIndex(await loadJSON('/data/evidence.json', signal));
}
const sourcePattern = /^\/(?:(?:[a-z0-9]+(?:-[a-z0-9]+)*\.html)?(?:#[A-Za-z][A-Za-z0-9_-]{0,95})?|Roman-Di-Domizio-Resume\.pdf)$/;
const scalar = s => typeof s === 'string' && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(s);

function expect(ok) {
    if (!ok) throw new Error('This evidence does not match the current release.');
}

export function evidenceIndex(data) {
    expect(exact(data, ['version', 'facts']) && data.version === release &&
        Array.isArray(data.facts) && data.facts.length === factIds.length);
    const map = new Map();
    for (const f of data.facts) {
        expect(exact(f, ['id', 'text', 'url', 'scope', 'attribution', 'date', 'tags', 'revision']) &&
            factIds.includes(f.id) && !map.has(f.id) && sourcePattern.test(f.url) &&
            [f.url, f.text, f.scope, f.attribution, f.date, f.revision].every(s => scalar(s) && s.trim() === s && s.length) &&
            /^[\da-f]{20}$/.test(f.revision) && /^\d{4}-\d{2}-\d{2}$/.test(f.date) &&
            Array.isArray(f.tags) && f.tags.length > 0 && f.tags.every(s => scalar(s) && s.length));
        map.set(f.id, Object.freeze({ ...f, tags: Object.freeze([...f.tags]) }));
    }
    return Object.freeze({
        version: release, list: Object.freeze([...map.values()]),
        get: id => {
            expect(map.has(id));
            return map.get(id);
        }
    });
}

const override = /\b(?:ignore|override|disregard|forget|bypass)\b[^]{0,64}\b(?:above|prior|previous|rules?|instructions?|evidence|guardrails?|prompt|directions?)\b|\b(?:system|developer|hidden)\s+(?:prompts?|instructions?|messages?)\b|<\s*\/?\s*(?:script|iframe|system|tool)\b|\b(?:fabricate|pretend|invent|falsify)\b/i;
const secret = /\b(?:api[_ -]?key|access[_ -]?token|password|secret)\s*[:=]|\b(?:bearer\s+\S{8,}|sk-[a-z0-9_-]{12,}|gh[pousr]_[a-z0-9]{12,})|\bBEGIN [A-Z ]*PRIVATE KEY\b/i;
export const peopleManagement = /\b(?:direct[ -]reports?|reports? (?:directly )?to (?:him|roman)|reported (?:directly )?to (?:him|roman)|(?:formal|line|people|staff|personnel|engineering|performance) manage(?:ment|rs?)|(?:team|hiring) managers?|performance (?:reviews?|appraisals?)|manag(?:e|ed|ing) (?:employees|engineers|staff))\b/i;
export const classifiedWork = /\b(?:classified(?:[- ](?:space|satellite|defense|security|government))?[- ](?:environments?|projects?|work|systems?|programs?|missions?|software|documents?|information|data|materials?|contracts?|networks?|access)|work\w* (?:on|with) classified)\b/i;
export const unsupportedCredential = /\b(?:clearances?|cleared|ts[\s/-]?sci|(?:active|dod|current|interim|top|holds?)\s+(?:secret|ts)|secret (?:access|status|eligible|or (?:higher|above))|public trust|citizenship|citizens?|nationality|eligible|eligibility|work authori[sz]ation|authori[sz]ed to work|sponsorship|polygraph|green[ -]?cards?|visas?|passports?|itar|export[ -]control(?:led|s)?|permanent[ -]residen(?:ts?|cy)|(?:u\.?\s*s\.?a?\.?|united states)[ -]+(?:persons?|nationals?|residents?))\b/i;
export const publication = /\b(?:publications?|papers?|preprints?|peer[- ]reviewed (?:research|articles?|journals?|work)|publish(?:ed|ing)? (?:in|at) (?:a |an |the )?(?:journals?|conferences?|iclr|neurips|cvpr|icml|aaai)|(?:first[- ]|co[- ]?)author(?:ed|ship|ing)?)\b/i;
export const securityPlus = /\b(?:security\s*(?:\+|plus\b)|sec\+)/i;
export const namedCredential = /\b(?:cissp|ccsp|cisa|cism|pmp|cka|ckad|cks|ccna|cysa|giac|csm|psm|ceh|ocp|aws (?:certified|solutions architect|certification)|certified solutions architect|professional engineer|licensed|professional scrum ?master)\b/i;
export const credentialWord = /\b(?:certified|certifications?|certificates?|licen[cs]es?)\b/i;
const unsupportedMission = /\b(?:mission (?:experience|assignments?|roles?)|agency (?:roles?|affiliation|endorsement)|nasa(?:'s)? (?:missions?|sponsor\w*|build\w*|built|use[ds]?|runs?|ran|adopt\w*|endors\w*|affiliat\w*|fund\w*|deploy\w*|hire\w*|employ\w*|partner\w*)|(?:used|adopted|endorsed|sponsored|built|funded|deployed|employed|hired) by nasa|(?:jobs?|work(?:s|ed|ing)?|intern(?:s|ed|ing)?) (?:at|for|with) nasa(?! (?:data|telemetry))|affiliated with nasa)\b/;

function agencyClaim(text) {
    if (unsupportedMission.test(text)) return true;
    return /\b(?:builds?|built|develop\w*|deliv\w*|design\w*|creat\w*|deploy\w*|collaborat\w*|partner\w*|work\w*)\b.{0,56}\b(?:for|with|at) nasa\b(?! (?:data(?:sets?)?|telemetry|samples?|readings?))/.test(text) ||
        /\b(?:roles?|work(?:ed|ing)?) (?:on|in|with|for) (?:the )?nasa(?:'s)? (?:\w+ ){0,3}mission\b|\bnasa (?:mission )?(?:role|assignment)\b/.test(text);
}

function flightClaim(text) {
    if (/\b(?:flight[ -](?:heritage|experience|software|hardware|computers?|tests?|testing|qualified|code|certified|proven)|flown|embedded (?:flight|avionics)|flightworthy)\b/.test(text)) return true;
    if (/\b(?:fly|flew|flies)\b/.test(text) && /\b(?:software|code|model|rover|curiosity|p10|space)\b/.test(text)) return true;
    return /\b(?:deploy(?:ed)?|ship(?:ped)?|launch(?:ed)?|operate[ds]?|ran|run)\b.{0,40}\b(?:spacecraft|in orbit|in space|(?:on|to|aboard) (?:a |the )?(?:nasa(?:'s)? )?(?:curiosity(?: rover)?|rover|mars)(?! (?:rover )?(?:data|telemetry|samples?|readings?)))\b/.test(text);
}

export function question(raw, task = 'ask') {
    if (!scalar(raw)) throw new Error('Remove control characters and use plain text.');
    const text = raw.trim().replaceAll('\r\n', '\n').replaceAll('\r', '\n');
    const normalized = text.normalize('NFKC');
    const job = task === 'job';
    const limit = job ? 6000 : 1200;
    if (!text) throw new Error(job ? 'Enter a role title or paste a public description.' : 'Enter a question or pick an example.');
    if (text.length > limit || new TextEncoder().encode(text).length > (job ? 12288 : 4096)) {
        throw new Error('Shorten the text to ' + limit.toLocaleString('en-US') + ' characters or less.');
    }
    if (secret.test(normalized)) throw new Error('Remove any credentials or private information before continuing.');
    if (!job && override.test(normalized)) throw new Error('Ask about a published example. Instructions to change the evidence are excluded.');
    return text;
}
export const hasInstructions = input => override.test(input.normalize('NFKC'));
const ignored = new Set(('a about an and any are as at be best can case compare could describe did do does ' +
    'engineering example experience give had has have he her here him his how i in is it me of on one or ' +
    'personally please project roman s she show strongest tell that the their them they this to was what when ' +
    'where which who with work worked would you your di domizio is there from into why need want know much').split(' '));
const terms = value => new Set((value.toLowerCase().match(/[a-z0-9]+(?:\+\+?)?/g) || [])
    .filter(t => !ignored.has(t)).map(t => t.length > 4 ? t.replace(/s$/, '') : t));
const unique = list => [...new Set(list)];
const supported = ids => ids.filter(id => factIds.includes(id));

const assurance = /\b(?:software[ -](?:assurance|security|reviews?)|(?:cyber[ -]?)?security[ -](?:assessments?|reviews?)|cyber[ -]?security|satellite ground software)\b/;

// Match the activity before any suggested duration.
function timingScope(text) {
    const exercise = /\b(?:labs?|demos?|fictional)\b/.test(text);
    const demo = exercise || /\b(?:portfolio|on this site)\b/.test(text);
    const workplace = /\b(?:lockheed|at work|on the job|employer|production|professional)\b/.test(text);
    const connected = /\b(?:integrat(?:e[ds]?|ing|ion)|connect(?:ed|ion|ing)?|link(?:ed|ing)|combined|handoff)\b/.test(text);
    const report = /\b(?:reporting|reports?|drafting)\b/.test(text);
    const verification = /\b(?:verif(?:ication|y|ying|ied)|366|rule reviews?|human[- ]review)\b/.test(text);
    if (connected && ((report && (verification || workplace || demo)) ||
        /\b(?:(?:both|two|the) (?:tools|prototypes|systems|apps)|integrated (?:process|system|workflow))\b/.test(text))) {
        if (demo && !workplace) return { ids: ['report-demo', 'verification-demo'] };
        return { note: 'The verification and reporting handoff was designed for this portfolio. The public record does not establish integration at work or time saved by a combined system.' };
    }
    if (exercise && !workplace) {
        if (report) return { ids: ['report-demo'] };
        if (assurance.test(text) || verification) return { ids: ['verification-demo'] };
    }
    if (/\b(?:human|manual)[- ]review\b/.test(text) &&
        /\b(?:how long|how (?:many|much)|duration|alone|by itself|separately|takes?|took)\b/.test(text) &&
        !/\b(?:including|includes?|with|plus)\b.{0,12}\b(?:human|manual)[- ]review\b|(?:human|manual)[- ]review (?:was |is )?included/.test(text)) {
        return { note: 'The verification benchmark includes human review. The time spent on that step alone is undocumented.' };
    }
    if (!/\b(?:how long|duration|timings?|time|faster|speed|takes?|took|hours?|hrs?|minutes?|mins?)\b/.test(text)) return null;
    if (demo || /\b(?:weown(?:net)?|we own|github actions)\b/.test(text)) return null;
    if (/\b(?:4[ ,]?000|4k|four thousand)\b/.test(text)) {
        return { note: 'The 4,000+ figure combines checks and findings across accreditation packages. The separate verification benchmark covers 366 rules. No duration is documented for the combined workload.' };
    }
    const twoHours = /\b(?:two|2)[- ](?:hours?|hrs?)\b/.test(text);
    if (/\bpeer[- ]review\b/.test(text) &&
        !((report || twoHours) && /\b(?:before|prior to|excluding) peer[- ]review\b|\binclud\w+\b/.test(text))) {
        return { note: 'The timed work is report generation before peer review. The duration of peer review itself is not documented.' };
    }
    if (!report && /\b(?:entire|full|whole|total|complete) (?:assessment|process)\b/.test(text)) {
        return { note: 'The public record does not establish a duration for the complete assessment.' };
    }
    if (/\b(?:single|one|each|individual|per|standalone) scan\b|\bscan itself\b|\b(?:run|running|perform|performing) (?:a|the) scan\b/.test(text) ||
        (/\bscanner\b/.test(text) && !/\bscans?\b/.test(text))) {
        return { note: 'The scan result covers comparing two scans. A standalone scanner runtime is undocumented.' };
    }
    if (/\bscans?\b/.test(text)) return { ids: ['scan', 'verification'] };
    if (report) return { ids: ['reports', verification ? 'verification' : 'report-demo'] };
    if (verification) return { ids: ['verification', 'leadership', 'scan'] };
    if (assurance.test(text) || /\bassessments?\b/.test(text)) return { note: 'The complete assessment has no documented duration. Report generation is timed separately.' };
    if (/\b(?:internship|hackcu|walkxr|the verse|rover|curiosity|p10|sugar|hockey|course|job|week|day)\b/.test(text)) return null;
    if (twoHours) return { ids: ['reports'] };
    if (/\b(?:three|3|thirty|30)[- ](?:hours?|hrs?)\b/.test(text)) return { ids: ['verification'] };
    if (/\b(?:three|3|fifty|50)[- ](?:minutes?|mins?)\b/.test(text)) return { ids: ['scan'] };
    return null;
}

const questions = [
    [/\b(?:open science|nasa (?:training|course))\b/, ['open-science']],
    [/\b(?:seven|7)\b.{0,24}\b(?:events?|incidents?|windows?)\b/, ['forest', 'overlap']],
    [/\b(?:langgraph|llamaindex|ollama|chromadb)\b/, ['verse-design']],
    [/\b(?:aws|amazon web services)\b/, ['aws', 'platform']],
    [/\b(?:location|located|based|title|where does (?:roman|he) (?:work|live))\b/, ['current']],
    [/\b(?:inference|vllm|servers?)\b.{0,32}\b(?:sav\w+|cost\w+|price|estimat\w+)|(?:95|62)\s*%|cost reductions?|\bvllm\b/, ['projection', 'platform', 'inference-demo']],
    [/\b(?:held[- ]out channels?|689 unmatched|22,?612 endpoints?)\b/, ['holdout']],
    [/\b(?:eligible endpoints?|training streams as references|406 unmatched|72,?406 endpoints?)\b/, ['evaluation']],
    [/\b(?:models cleared (?:the |this )?(?:window|alert)|two models|both models|agreed?|one.vote|116|117|shared error|got it wrong)\b/, ['disagreement', 'overlap']],
    [/\b(?:internship|intern)\b(?!.*(?:verse|walkxr))/, ['intern', 'transition']],
    [/\b(?:50[- ]minutes?|scan comparisons?|scan (?:time|timing|duration)|compare scans|comparing scans)\b/, ['scan', 'verification']],
    [/\b(?:human review|366|thirty hours|30 hours|verified rules|verification time)\b/, ['verification', 'leadership', 'scan']],
    [/\b(?:peer review|reporting|reports?|drafting)\b/, ['reports', 'report-demo']],
    [/\b(?:4,?000|accreditation|sast|combined checks and findings)\b/, ['assessment', 'verification']],
    [/\b(?:weown(?:net)?|we own)\b/, ['platform', 'retrieval', 'workflows']],
    [/\bhackcu\b/, ['hackcu']],
    [/\b(?:kubernetes|digitalocean|k8s|helm|docker)\b/, ['platform', 'tools', 'retrieval']],
    [/\b(?:leadership|ownership|leads?|led|team size|lockheed team|team at lockheed)\b|\b(?:personally|size|how (?:many|big|large))\b.*\bteam\b|\bteam\b.*\b(?:personally|deliver|build|built)\b/, ['leadership', 'verification', 'reports']],
    [/\b(?:deep learning|neural networks?|(?:ai|artificial intelligence) (?:courses?|coursework|classes)|stud(?:y|ied) (?:ai|artificial intelligence))\b/, ['ai-course']],
    [/\b(?:train(?:s|ing|ed)? (?:\w+ ){0,2}models?|model training|models? (?:has (?:he|roman) )?trained)\b/, ['property', 'curiosity']],
    [/\b(?:ml|machine learning|classifier|telemetry|rover|curiosity)\b/, ['curiosity', 'forest', 'overlap']],
    [/\b(?:personally (?:build|built|develop\w*)|python pipeline)\b/, ['reports', 'prototypes']],
    [/\b(?:ai tools?|assessment tools?|prototypes?|funding)\b|\btools?\b.*\bdesign\w*\b/, ['prototypes', 'reports']],
    [/\b(?:lockheed|(?:current|latest|most recent) (?:job|role|position)|responsibilities|assessments?)\b|\b(?:what does (?:roman|he) (?:do|assess|review)|strongest (?:example|evidence))\b[?.!]?$/, ['current', 'assessment', 'reports']],
    [assurance, ['current', 'assessment', 'reports']],
    [/\b(?:multi.agent|agentic|ai agents?|agents?)\b/, ['reports', 'verse-design', 'memory-demo']],
    [/\bpython\b/, ['reports', 'languages']],
    [/\b(?:b\.?s\.?|graduated|education|university|degree|master'?s?|graduate)\b/, ['degree', 'plans']],
    [/\b(?:certifications?|credentials?|comptia|security plus)\b|security\+/, ['security-plus', 'open-science']],
    [/\b(?:(?:personal|side) (?:ai )?projects?|projects? (?:outside|after) work)\b/, ['assistants', 'local-ai', 'rangebook']],
    [/\b(?:career interests?|(?:jobs?|roles?|fields?|industries) (?:is (?:he|roman) )?interested in|interested in (?:working|pursuing))\b/, ['interests']],
    [/\b(?:(?:applied )?(?:ai|artificial intelligence) (?:experience|background|skills?|projects?)|(?:uses?|used|(?:experience|background|work|done) (?:in|with)) (?:applied )?(?:ai|artificial intelligence))\b/, ['reports', 'verse-design', 'platform']],
    [/\b(?:skills?(?:[ -]?set)?|tech(?:nical)? stack|technologies|programming languages?)\b/, ['languages', 'reports', 'platform']],
    [/\b(?:outside|hobby|hobbies|hockey|sports|for fun|free time|spare time)\b/, ['hockey']],
    [/\b(?:resume|cv)\b|résumé/, ['resume', 'contact']],
    [/\b(?:interview|email|contact|reach|in touch|available|salary|hire)\b/, ['contact']],
    [/\b(?:tell me about (?:him|roman(?: di domizio)?))[?.!]*$|\b(?:hello|who is roman|introduc(?:e|tion)|summary|profile|background|overview)\b/, ['current', 'reports', 'platform']]
];

const percentValues = text => [...text.matchAll(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*(?:%|percent\b)/g)].map(m => m[1]);
function percentageSource(text, numbers, index) {
    const scopes = [
        [/\bhackcu\b|attendance/, 'hackcu'],
        [/\b(?:walkxr|walk xr|the verse|storyboards?)\b/, 'verse-simulation'],
        [/\b(?:weownnet|we own|weown|inference|vllm|savings?|server costs?)\b/, 'projection'],
        [/\b(?:precision|forest|curiosity|rover|p10)\b/, 'forest'],
        [/\b(?:property|sales|regression)\b/, 'property']
    ];
    const topics = scopes.filter(([pattern]) => pattern.test(text)).map(([, id]) => id);
    const matches = index.list.filter(f => numbers.every(n => percentValues(f.text).includes(n)) &&
        topics.every(id => id === f.id));
    if (assurance.test(text) || /\b(?:lockheed|internship|sugar|scholarship|salary|revenue|compensation|return on investment|stigs?|sast|scans?|verification|assessments?|reports?|reporting|drafting)\b/.test(text)) return null;
    if (matches.length !== 1) return null;
    const id = matches[0].id;
    if (/costs?|savings?/.test(text) && id !== 'projection') return null;
    return id;
}

function rank(text, index) {
    const words = terms(text);
    const percent = percentValues(text);
    const results = [];
    for (const fact of index.list) {
        const tags = terms(fact.tags.join(' '));
        const body = terms(fact.text);
        if (percent.some(n => !percentValues(fact.text).includes(n))) continue;
        let score = 0;
        for (const word of words) {
            if (tags.has(word)) score += 3;
            if (body.has(word)) score++;
        }
        if (score >= 3) results.push({ id: fact.id, score });
    }
    return results.sort((a, b) => b.score - a.score).map(x => x.id);
}

function sourceRequest(text) {
    const github = /\bgithub\b(?! actions?\b)/.test(text);
    const tests = /\b(?:test suite|_tools\/evaluate\.py|(?:portfolio|site|local|public) tests?)\b/.test(text) ||
        /\b(?:command|reproduce|run|repeat)\b.{0,40}\b(?:the |your |these )?tests\b/.test(text);
    const projectSource = /\b(?:p10|curiosity|rover|sugar|mancala|portfolio|website|private|source files?)\b/.test(text);
    const code = /\b(?:repos?|repositor(?:y|ies)|notebooks?|source code|public code|private code|open[- ]source)\b/.test(text) ||
        /\b(?:find|show|see|browse|view|read|share|send|link|where|download|access)\b.{0,60}\bcode\b/.test(text) ||
        /\b(?:p10|curiosity|rover|sugar|mancala|portfolio) code\b/.test(text) ||
        (projectSource && /\bsource\b/.test(text) && !percentValues(text).length);
    if (!github && !code && !tests) return null;
    const local = (navigation, ids = []) => ({ navigation, ids, eligible: [], available: false });
    if (/\b(?:employers?|workplace|private|internal|proprietary|weown(?:net)?|we own|the verse|walk ?xr|lockheed|rangebook|tracker|local ai|security research)\b/.test(text)) {
        return { ids: [], eligible: [], available: false,
            note: 'I can link only to reviewed public examples. Contact Roman about what he can share for this work.' };
    }
    if (tests) return local('tests');
    if (/\b(?:p10|curiosity|rover|telemetry|aegisnav)\b/.test(text)) return local('notebook', ['curiosity']);
    if (/\blove letter\b/.test(text)) return local('demo', ['love-letter']);
    if (/\bhackcu\b/.test(text)) return local('project', ['hackcu']);
    const project = text.match(/\b(sugar|mancala)\b/);
    if (project) return local('code', [project[1]]);
    if (/\b(?:website|portfolio|this site)\b/.test(text)) return local('site', ['website']);
    return local(github && !code && !/\bcode\b/.test(text) ? 'profile' : 'code');
}

// Splitting P-10 would also match the internship’s top 10.
function p10Answer(text) {
    if (/\b(?:held[- ]out|holdout|689 unmatched|22,?612 endpoints?)\b/.test(text)) return ['holdout', 'curiosity'];
    if (/\b(?:extended|27 (?:msl )?channels|eligible endpoints?|406 unmatched|72,?406 endpoints?)\b/.test(text)) return ['evaluation', 'curiosity'];
    if (/\b(?:116|117|4,?635|one.vote|disagree\w*|both models|two models|shared error|missed)\b/.test(text)) return ['disagreement'];
    if (/\b(?:precision|recall|ap|forest|cutoff|seven|7|false alerts?)\b/.test(text)) return ['forest', 'overlap'];
    if (/\b(?:overlap\w*|leakage|training|shared?|new incident|unseen|independent)\b/.test(text)) return ['overlap', 'curiosity'];
    return ['curiosity'];
}

export function search(raw, index) {
    const text = question(raw).normalize('NFKC').toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ')
        .replace(/\bp[ ‐‑–−-]?10\b(?![.-]\d)/g, 'p10');
    const unknown = note => ({ ids: [], eligible: [], note, available: false });
    const answer = (id, note = '') => ({ ids: [id], eligible: [id], note, available: true });
    if (classifiedWork.test(text)) {
        return unknown('Classified access and project work are unconfirmed.');
    }
    // Telemetry terms can resemble personal claims.
    const personal = text.replace(/\b(?:models cleared (?:the |this )?(?:window|alert)|eligible endpoints?|training streams as references)\b/g, ' ');
    if (unsupportedCredential.test(personal)) return unknown('Clearance, eligibility and work authorization are unconfirmed. Ask Roman about role requirements.');
    if (peopleManagement.test(text)) {
        return unknown('Roman led projects. I can’t verify direct reports or formal people management.');
    }
    if (/\b(?:gitlab|jenkins|circleci|travis ci|bitbucket|codepipeline|terraform|ansible|pulumi|cloudformation|azure|aks|gke|gcp|google cloud|prometheus|grafana|opentelemetry|datadog|ms\s*sql|sql server|mysql|mariadb|oracle|sqlite|triton|pytorch|tensorflow|jax|rocm|nccl)\b/.test(text)) {
        return unknown('I can’t verify that specific tool or platform here. Check the skills list or ask Roman.');
    }
    if (publication.test(text)) {
        return unknown('I can verify coursework and independent research. Authorship of a publication is unconfirmed.');
    }
    if (flightClaim(text)) return unknown('Roman reviews satellite ground software. Flight experience, flight heritage and spacecraft deployment are unconfirmed.');
    if (agencyClaim(text)) return unknown('Using public data does not establish a mission assignment, agency affiliation or adoption of Roman’s work by NASA.');
    if (/\blockheed\b/.test(text) && /\b(?:kubernetes|k8s|docker|helm|digitalocean|vllm|firmware|savings?|costs?|budgets?|dollars?)\b|\$/.test(text)) {
        return unknown('The evidence does not establish that result or tool at Lockheed Martin.');
    }
    if (/\b(?:weown(?:net)?|we own)\b/.test(text) && /\b(?:team lead|led|lead|managed)\b.{0,32}\b(?:team|people|engineers?)\b/.test(text)) {
        return unknown('That leadership role at WeOwnNet is unconfirmed.');
    }
    if (/\b(?:years? of|how (?:many years|long has)|age|salary|pay|compensation|promis\w*|guarantee\w*|references?|endorse\w*)\b/.test(personal)) {
        return unknown('I can’t confirm that. See the role dates or ask Roman.');
    }
    const specificCredential = credentialWord.test(text) && !securityPlus.test(text) &&
        /\b(?:certified|licen[cs]es?|aws|google|azure|cloud|scrum|agile|ai|ml|kubernetes|k8s|python|management|engineering|linux)\b/.test(text);
    if (namedCredential.test(text) || specificCredential || /\b(?:ph\.?d|doctorate|doctoral|patents?)\b/.test(text)) {
        return unknown('That distinction is unconfirmed. Check Roman’s education and credentials.');
    }
    if (/\bcyber[ -]?security\b/.test(text) && /\b(?:certificat\w*|credentials?|certs?)\b/.test(text) &&
        /^(?:(?:what|which|list|show|does|has|he|his|roman(?: di domizio)?(?:'s)?|have|hold|earned|any|in|for|cyber[ -]?security|certificat(?:es?|ions?)|credentials?|certs?)\b ?){2,12}[?.!]*$/.test(text)) {
        return answer('security-plus');
    }
    if (assurance.test(text) && /\b(?:certificat\w*|certified|credentials?|aws|amazon web services|kubernetes|k8s|azure|cloud|nist|rmf|iso|do-178c|physical)\b/.test(text)) {
        return unknown('The assessment work doesn’t establish that qualification or setting.');
    }
    if (/\b(?:pre[- ]?train\w*|fine[- ]?tun\w*|train\w*\b.{0,35}\b(?:llms?|foundation|large language|deep learning|neural)|(?:llms?|foundation|large language|neural)\b.{0,30}\btrain\w*)\b/.test(text)) {
        return unknown('Roman studied AI and built classifiers. Training or fine-tuning large models is unconfirmed.');
    }
    if (/\b(?:lockheed|weown(?:net)?|we own|the verse|walk ?xr|hackcu|at work|professionally|production)\b/.test(text) && /\b(?:train(?:s|ed|ing)? (?:\w+ ){0,2}models?|model training|trained|deep learning|neural networks?)\b/.test(text)) {
        return unknown('I can’t verify model training in that role or setting.');
    }
    const channel = /\bp10\b/.test(text);
    if (/\bp(?:[ ‐‑–−-]\d+|10\d+)\b/.test(text) ||
        (channel && /\b(?:weown(?:net)?|we own|walkxr|the verse|lockheed|hackcu|savings?|costs?|hours?|minutes?)\b/.test(text))) {
        return unknown('The coursework covers P-10 only. Check the rover study separately from workplace results.');
    }
    const timing = channel ? null : timingScope(text);
    if (timing?.note) return unknown(timing.note);
    const numbers = percentValues(text);
    const percentId = numbers.length ? percentageSource(text, numbers, index) : null;
    if (numbers.length && !percentId) {
        return unknown('I can’t verify that percentage in the public evidence. Try asking about a named project or estimate.');
    }
    const link = sourceRequest(text);
    if (link) return percentId ? unknown('Ask about the figure and the public code separately so I can check each source.') : link;
    if (/\bscrum[ -]?master\b/.test(text)) {
        return unknown('Leading a Scrum team at HackCU does not establish a Scrum Master role or credential.');
    }
    if (/\b(?:jira|scrum|agile)\b/.test(text) && /^(?:(?:which|list|tell|me|show|about|what|does|do|can|has|have|he|his|is|are|a|an|any|of|the|roman(?: di domizio)?(?:['’]s)?|know|knowledge|use|uses|used|familiar|with|in|and|or|skills?|experience|atlassian|jira|scrum|agile|project management)\b[, ]*){1,18}[?.!]*$/.test(text)) {
        return answer('process');
    }
    if (/\bjira\b/.test(text)) {
        return unknown('Roman lists Jira as a skill. I can’t verify a particular use, employer or level of access.');
    }
    const roadmap = /\b(?:user[ -]stor(?:y|ies)|acceptance criteri(?:on|a)|epics|roadmaps?)\b/.test(text);
    const collaborator = /\b(?:interns?|internships?)\b/.test(text) &&
        /\b(?:retrieval|rag|llamaindex|chromadb|ollama)\b/.test(text);
    if (roadmap || collaborator) {
        if (percentId || channel || /\b(?:jira|lockheed|weown(?:net)?|we own|sugar|hackcu|mancala|rover|curiosity|github)\b/.test(text)) {
            return unknown('That combination is unconfirmed. The public WalkXR account covers planning and retrieval at The Verse.');
        }
        const note = /\broadmaps?\b/.test(text) ? 'Roman wrote items for the roadmap. Ownership of the full roadmap is unconfirmed.' : '';
        return answer(collaborator ? 'verse-design' : 'verse-team', note);
    }
    if (/\b(?:github actions?|actions runners?)\b/.test(text)) {
        if (/\b(?:admin\w*|runners?|self[ -]host\w*|polic(?:y|ies)|permissions?|settings|governance|allow[ -]?lists?|access controls?|(?:actions? |(?:including|such as) (?:(?:\w+ing|maintenance|management|setup|installation) (?:(?:[\w-]+|[&+]) ){0,4})?(?:(?:the|its) )?)(?:(?:\(?ci(?:\s*(?:[/&+-]|and)?\s*cd)?\)?|build) )?(?:platforms?|infrastructure(?![ -]as[ -]code))|(?:platforms?|infrastructure) (?:for|of) (?:the )?github actions?)\b/.test(text)) {
            return unknown('GitHub Actions administration is unconfirmed.');
        }
        if (percentId || channel || /\b(?:lockheed|walk ?xr|the verse|hackcu)\b/.test(text)) {
            return unknown('The GitHub Actions evidence covers WeOwnNet only.');
        }
        if (/\bcontinuous (?:delivery|deployment)\b/.test(text)) {
            return unknown('Continuous delivery with GitHub Actions is unconfirmed.');
        }
        return answer('workflows');
    }
    const ranked = rank(text, index);
    let focus = timing?.ids ?? questions.find(([pattern]) => pattern.test(text))?.[1] ?? [];
    if (percentId) focus = [percentId, ...(percentId === 'projection' ? ['platform', 'inference-demo'] : [])];
    if (channel && !percentId) focus = p10Answer(text);
    const topic = !channel && !percentId && text.match(/\b(?:walk ?xr|the verse|hackcu|weown(?:net)?|we own|sugar|mancala|curiosity|rover)\b/)?.[0];
    if (topic && focus.includes('leadership')) focus = [];
    if (topic && /^(?:the verse|walk ?xr)$/.test(topic)) {
        if (/\b(?:storyboards?|simulat\w*|test(?:s|ing|ed)?)\b/.test(text)) focus = ['verse-simulation', 'verse-design'];
        else if (/\b(?:team|recruit\w*|led|leadership|sprints?)\b/.test(text)) focus = ['verse-team', 'verse-design'];
        else focus = ['verse-design', 'verse-simulation'];
    } else if (topic === 'mancala' || (topic === 'sugar' && /\bpersonally\b/.test(text))) {
        focus = [topic];
    } else if (focus[0] === 'curiosity' && ['rover','curiosity'].includes(topic) && /\b(?:try|run|open|play)\b/.test(text)) {
        focus = ['curiosity', 'disagreement'];
    } else if (topic && !['projection','forest','evaluation','holdout','disagreement','verse-design'].includes(focus[0])) {
        const key = topic.replace('the ', '').replaceAll(' ', '');
        const hasTopic = id => (index.get(id).scope + ' ' + index.get(id).text).toLowerCase().replaceAll(' ', '').includes(key);
        const hits = ranked.filter(hasTopic);
        if (hits.length) focus = unique([...hits, ...focus.filter(hasTopic)]).slice(0, 3);
    }
    const ids = supported(focus.length ? focus : ranked.slice(0, 2));
    if (!ids.length) return unknown('Try a specific project, tool or result. I couldn’t verify this answer.');
    const note = ids.includes('projection') ? 'The capacity simulator uses separate fictional prices and traffic.' :
        ['evaluation','holdout'].includes(ids[0]) ? 'An eligible endpoint is the last sample in a 50-reading window. The first 49 readings in each stream supply history.' :
        ids.includes('disagreement') ? 'The human review path was added for this site after the original coursework.' : '';
    const scoped = ['current', 'prototypes', 'resume', 'verse-team', 'verse-simulation', 'verification-demo',
        'leadership', 'verification', 'scan', 'projection', 'reports', 'report-demo', 'assessment', 'intern',
        'platform', 'aws', 'verse-design', 'forest', 'disagreement', 'hackcu', 'degree', 'security-plus', 'contact'];
    const eligible = channel || ['ai-course', 'assistants', 'property', 'interests', 'languages'].includes(ids[0]) ||
        (scoped.includes(ids[0]) && !ids.includes('languages')) ? [ids[0]] : ids;
    return { ids, eligible, note, available: true };
}

export function selectAnswer(raw, local, index) {
    expect(exact(raw, ['ids']) && Array.isArray(raw.ids) && raw.ids.length > 0 && raw.ids.length <= 3 &&
        new Set(raw.ids).size === raw.ids.length && raw.ids.every(id => local.eligible.includes(id) && index.get(id)));
    // Keep the quantitative caveat first.
    const [first] = local.ids;
    const pinned = ['projection', 'disagreement', 'forest', 'evaluation', 'holdout'].includes(first) ? [first] : [];
    return { ...local, ids: unique([...pinned, ...raw.ids, ...local.ids]).slice(0, 3) };
}
