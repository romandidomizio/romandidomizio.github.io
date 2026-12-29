// Public claims and local search. This module neither sends a question nor
// accepts free-form wording from a provider. The local release pins every byte.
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
export const classifiedWork = /\b(?:classified(?:[- ](?:space|satellite|defense|security|government))?[- ](?:environments?|projects?|work|systems?|programs?|missions?|software|documents?|information|data|materials?|contracts?|networks?|access)|work\w* (?:on|with) classified)\b/i;
export const unsupportedCredential = /\b(?:clearances?|cleared|ts[\s/-]?sci|(?:active|dod|current|interim|top|holds?)\s+(?:secret|ts)|secret (?:access|status|eligible|or (?:higher|above))|public trust|citizenship|citizens?|nationality|eligible|eligibility|work authori[sz]ation|authori[sz]ed to work|sponsorship|polygraph|green[ -]?cards?|visas?|passports?|itar|export[ -]control(?:led|s)?|permanent[ -]residen(?:ts?|cy)|(?:u\.?\s*s\.?a?\.?|united states)[ -]+(?:persons?|nationals?|residents?))\b/i;
// A publication is a different claim from using a published dataset.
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
    // Running a model on published telemetry is different from flying it.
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

// Name the activity before considering a suggested duration. A report
// question that mentions three hours is still a question about reporting.
function timingScope(text) {
    const demo = /\b(?:labs?|demos?|portfolio|fictional|on this site)\b/.test(text);
    const workplace = /\b(?:lockheed|at work|on the job|employer|production|professional)\b/.test(text);
    const connected = /\b(?:integrat(?:e[ds]?|ing|ion)|connect(?:ed|ion|ing)?|link(?:ed|ing)|combined|handoff)\b/.test(text);
    const report = /\b(?:reporting|reports?|drafting)\b/.test(text);
    const verification = /\b(?:verif(?:ication|y|ying|ied)|366|rule reviews?|human[- ]review)\b/.test(text);
    if (connected && ((report && (verification || workplace || demo)) ||
        /\b(?:(?:both|two|the) (?:tools|prototypes|systems|apps)|integrated (?:process|system|workflow))\b/.test(text))) {
        if (demo && !workplace) return { ids: ['report-demo', 'verification-demo'] };
        return { note: 'The verification and reporting handoff was designed for this portfolio. The public record does not establish integration at work or time saved by a combined system.' };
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
    if (/\bassessment\b/.test(text)) return { note: 'The complete assessment has no documented duration. Report generation is timed separately.' };
    if (/\b(?:internship|hackcu|walkxr|the verse|rover|curiosity|p10|sugar|hockey|course|job|week|day)\b/.test(text)) return null;
    if (twoHours) return { ids: ['reports'] };
    if (/\b(?:three|3|thirty|30)[- ](?:hours?|hrs?)\b/.test(text)) return { ids: ['verification'] };
    if (/\b(?:three|3|fifty|50)[- ](?:minutes?|mins?)\b/.test(text)) return { ids: ['scan'] };
    return null;
}

// The first matching question supplies a direct example and relevant context.
// The final branch is ordinary lexical matching against the approved tags.
const questions = [
    [/\b(?:open science|nasa (?:training|course))\b/, ['open-science']],
    [/\b(?:seven|7)\b.{0,24}\b(?:events?|incidents?|windows?)\b/, ['forest', 'overlap']],
    [/\b(?:langgraph|llamaindex|ollama|chromadb)\b/, ['verse-design']],
    [/\b(?:aws|amazon web services)\b/, ['aws', 'platform']],
    [/\b(?:location|located|based|current role|job title|current job|where does roman work)\b/, ['current', 'leadership']],
    [/\b(?:walkxr|walk xr|the verse)\b.*\b(?:team|recruit|leadership)\b|\bteam\b.*\b(?:the verse|walkxr)\b/, ['verse-team', 'verse-design']],
    [/\b(?:built|deployed|production|designed)\b.*\b(?:walkxr|walk xr|the verse)\b/, ['verse-design', 'verse-simulation']],
    [/\b(?:inference|vllm|servers?)\b.{0,32}\b(?:sav\w+|cost\w+|price|estimat\w+)|(?:95|62)\s*%|cost reductions?|\bvllm\b/, ['projection', 'platform', 'inference-demo']],
    [/\b(?:held[- ]out channels?|689 unmatched|22,?612 endpoints?)\b/, ['holdout']],
    [/\b(?:eligible endpoints?|training streams as references|406 unmatched|72,?406 endpoints?)\b/, ['evaluation']],
    [/\b(?:models cleared (?:the |this )?(?:window|alert)|two models|both models|agreed?|one.vote|116|117|shared error|got it wrong)\b/, ['disagreement', 'overlap']],
    [/\b(?:internship|intern)\b(?!.*(?:verse|walkxr))/, ['intern', 'transition']],
    [/\b(?:50[- ]minutes?|scan comparisons?|scan (?:time|timing|duration)|compare scans|comparing scans)\b/, ['scan', 'verification']],
    [/\b(?:human review|366|thirty hours|30 hours|verified rules|verification time)\b/, ['verification', 'leadership', 'scan']],
    [/\b(?:peer review|assessment report|reporting|reports?|drafting)\b/, ['reports', 'report-demo']],
    [/\b(?:4,?000|accreditation)\b/, ['assessment', 'verification']],
    [/\b(?:leadership|strongest|ownership|personally)\b|\b(?:lead|led|size)\b.*\b(?:team|people|engineers)\b|\b(?:team|people|engineers)\b.*\b(?:size|lead|led)\b/, ['leadership', 'verification', 'reports']],
    [/\b(?:now|current|title|position|occupation|based|located|works?|job)\b.*\b(?:at|role|location|today)\b|where (?:is|does) roman (?:work|live)|\blockheed\b/, ['current', 'leadership', 'verification']],
    [/\b(?:weown(?:net)?|we own)\b/, ['platform', 'retrieval', 'workflows']],
    [/\b(?:the verse|walkxr|walk xr)\b/, ['verse-design', 'verse-simulation', 'verse-team']],
    [/\bhackcu\b/, ['hackcu']],
    [/\b(?:multi.agent|agentic|ai agents?|agents?)\b/, ['reports', 'verse-design', 'memory-demo']],
    [/\b(?:ml|machine learning|classifier|telemetry|rover|curiosity)\b/, ['curiosity', 'forest', 'overlap']],
    [/\bpython\b/, ['reports', 'leadership', 'languages']],
    [/\b(?:b\.?s\.?|graduated|education|university|degree|master'?s?|graduate)\b/, ['degree', 'plans']],
    [/\b(?:certifications?|credentials?|comptia|security plus)\b|security\+/, ['security-plus', 'open-science']],
    [/\b(?:outside|hobby|hobbies|hockey|sports|for fun|free time|spare time)\b/, ['hockey']],
    [/\b(?:resume|cv)\b|résumé/, ['resume', 'contact']],
    [/\b(?:interview|email|contact|reach|available|salary|hire)\b/, ['contact']],
    [/\b(?:hello|who is roman|introduce|background|overview)\b/, ['current', 'verification', 'platform']]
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
    if (/\b(?:lockheed|internship|sugar|scholarship|salary|revenue|compensation|return on investment|security reviews?|stig|scans?|verification)\b/.test(text)) return null;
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

// Navigation is resolved here even when a provider is enabled. A response
// may only contain known fact IDs. It cannot choose a link or a URL.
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

// A channel ID is one term. Splitting P-10 would match a “top 10” tag
// on an unrelated role. A named metric takes precedence over the overview.
function p10Answer(text) {
    if (/\b(?:held[- ]out|holdout|689 unmatched|22,?612 endpoints?)\b/.test(text)) return ['holdout', 'curiosity'];
    if (/\b(?:extended|27 (?:msl )?channels|eligible endpoints?|406 unmatched|72,?406 endpoints?)\b/.test(text)) return ['evaluation', 'curiosity'];
    if (/\b(?:116|117|4,?635|one.vote|disagree\w*|both models|two models|shared error|missed)\b/.test(text)) return ['disagreement'];
    if (/\b(?:precision|recall|ap|forest|cutoff|seven|7|false alerts?)\b/.test(text)) return ['forest', 'overlap'];
    if (/\b(?:overlap\w*|leakage|training|shared?|new incident|unseen|independent)\b/.test(text)) return ['overlap', 'curiosity'];
    return ['curiosity'];
}

export function search(text, index) {
    const normalized = question(text).normalize('NFKC').toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ')
        .replace(/\bp[ ‐‑–−-]?10\b(?![.-]\d)/g, 'p10');
    const unknown = note => ({ ids: [], eligible: [], note, available: false });
    if (classifiedWork.test(normalized)) {
        return unknown('The public record does not establish access to classified material or work on a classified project.');
    }
    // These phrases describe telemetry. Screen the rest for personal claims.
    const personal = normalized.replace(/\b(?:models cleared (?:the |this )?(?:window|alert)|eligible endpoints?|training streams as references)\b/g, ' ');
    if (unsupportedCredential.test(personal)) return unknown('The public material does not establish clearance, eligibility or work authorization. Roman can discuss role requirements directly.');
    if (publication.test(normalized)) {
        return unknown('The public record covers independent research and coursework. It does not establish authorship of a research publication.');
    }
    if (flightClaim(normalized)) return unknown('Roman reviews satellite ground software. The public record does not establish flight experience, flight heritage or deployment on a spacecraft.');
    if (agencyClaim(normalized)) return unknown('Using public data does not establish a mission assignment, agency affiliation or adoption of Roman’s work by NASA.');
    if (/\blockheed\b/.test(normalized) && /\b(?:kubernetes|k8s|docker|helm|digitalocean|vllm|savings?|costs?|budgets?|dollars?)\b|\$/.test(normalized)) {
        return unknown('The public record does not establish that result or tool at Lockheed Martin. Check each role’s scope separately.');
    }
    if (/\b(?:weown(?:net)?|we own)\b/.test(normalized) && /\b(?:team lead|led|lead|managed)\b.{0,32}\b(?:team|people|engineers?)\b/.test(normalized)) {
        return unknown('The public account does not establish that leadership responsibility at WeOwnNet.');
    }
    if (/\b(?:years? of|how (?:many years|long has)|age|salary|pay|compensation|promis\w*|guarantee\w*|references?|endorse\w*)\b/.test(personal)) {
        return unknown('The public evidence does not establish that answer. See the role dates or ask Roman directly.');
    }
    const specificCredential = credentialWord.test(normalized) && !securityPlus.test(normalized) &&
        /\b(?:certified|licen[cs]es?|aws|google|azure|cloud|scrum|agile|ai|ml|kubernetes|k8s|python|management|engineering|linux)\b/.test(normalized);
    if (namedCredential.test(normalized) || specificCredential || /\b(?:ph\.?d|doctorate|doctoral|patents?)\b/.test(normalized)) {
        return unknown('That credential or distinction is not established by the public record. Check his education and listed credentials.');
    }
    const channel = /\bp10\b/.test(normalized);
    if (/\bp(?:[ ‐‑–−-]\d+|10\d+)\b/.test(normalized) ||
        (channel && /\b(?:weown(?:net)?|we own|walkxr|the verse|lockheed|hackcu|savings?|costs?|hours?|minutes?)\b/.test(normalized))) {
        return unknown('The coursework covers P-10 only. Check the rover study separately from workplace results.');
    }
    const timing = channel ? null : timingScope(normalized);
    if (timing?.note) return unknown(timing.note);
    const numbers = percentValues(normalized);
    const percentId = numbers.length ? percentageSource(normalized, numbers, index) : null;
    if (numbers.length && !percentId) {
        return unknown('I can’t verify that percentage in the public evidence. Try asking about a named project or estimate.');
    }
    const link = sourceRequest(normalized);
    if (link) return percentId ? unknown('Ask about the figure and the public code separately so I can check each source.') : link;
    if (/\bgithub actions?\b/.test(normalized)) {
        if (percentId || channel || /\b(?:lockheed|walk ?xr|the verse|hackcu)\b/.test(normalized)) {
            return unknown('The public example of GitHub Actions is at WeOwnNet. Check other results separately.');
        }
        return { ids: ['workflows'], eligible: ['workflows'], note: '', available: true };
    }
    const ranked = rank(normalized, index);
    let focus = timing?.ids ?? questions.find(([pattern]) => pattern.test(normalized))?.[1] ?? [];
    if (percentId) focus = [percentId, ...(percentId === 'projection' ? ['platform', 'inference-demo'] : [])];
    if (channel && !percentId) focus = p10Answer(normalized);
    const topic = normalized.match(/\b(?:walkxr|walk xr|the verse|hackcu|weownnet|we own|weown|sugar|curiosity|rover)\b/);
    // “Run” alone can also match a mission. Keep the rover study first
    // when a visitor asks to try that example.
    if (focus[0] === 'curiosity' && ['rover','curiosity'].includes(topic?.[0]) && /\b(?:try|run|open|play)\b/.test(normalized)) focus = ['curiosity', 'disagreement'];
    if (topic && focus.includes('leadership')) focus = [];
    if (topic && !channel && !percentId && !['projection','forest','evaluation','holdout'].includes(focus[0]) && !focus.includes('disagreement') && !/langgraph|ollama|chromadb|llamaindex/.test(normalized)) {
        const key = topic[0].replace('the ', '').replaceAll(' ', '');
        const hasTopic = id => (index.get(id).scope + ' ' + index.get(id).text).toLowerCase().replaceAll(' ', '').includes(key);
        const hits = ranked.filter(hasTopic);
        if (hits.length) focus = unique([...(focus.includes('verse-team') && /team|recruit/i.test(normalized) ? ['verse-team'] : []), ...hits, ...focus.filter(hasTopic)]).slice(0, 3);
    }
    const ids = supported(focus.length ? focus : ranked.slice(0, 2));
    if (!ids.length) return unknown('I couldn’t find a supported answer in Roman’s public material. Try a project name, tool or published result.');
    const note = ids.includes('projection') ? 'The capacity simulator uses separate fictional prices and traffic.' :
        ['evaluation','holdout'].includes(ids[0]) ? 'An eligible endpoint is the last sample in a 50-reading window. The first 49 readings in each stream supply history.' :
        ids.includes('disagreement') ? 'The human review path was added for this site after the original coursework.' : '';
    const scoped = ['leadership', 'verification', 'scan', 'projection', 'reports', 'report-demo', 'assessment', 'intern',
        'platform', 'aws', 'verse-design', 'forest', 'disagreement', 'hackcu', 'degree', 'security-plus', 'contact'];
    const eligible = channel || (scoped.includes(ids[0]) && !ids.includes('languages')) ? [ids[0]] : ids;
    return { ids, eligible, note, available: true };
}

export function selectAnswer(raw, local, index) {
    expect(exact(raw, ['ids']) && Array.isArray(raw.ids) && raw.ids.length > 0 && raw.ids.length <= 3 &&
        new Set(raw.ids).size === raw.ids.length && raw.ids.every(id => local.eligible.includes(id) && index.get(id)));
    const required = local.ids[0];
    // Preserve the caveats for projections and small-sample results even
    // when a model selects a different applicable item from the same source.
    if (['projection', 'disagreement', 'forest', 'evaluation', 'holdout'].includes(required)) {
        return { ...local, ids: unique([required, ...raw.ids, ...local.ids]).slice(0, 3) };
    }
    return { ...local, ids: unique([...raw.ids, ...local.ids]).slice(0, 3) };
}
