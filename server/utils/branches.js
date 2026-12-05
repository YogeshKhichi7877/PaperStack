
const OFFICIAL_BRANCHES = Object.freeze([
  'CSE',
  'CSE (AI-ML)',
  'Cyber Security',
  'Mathematics and Computing',
  'ECE',
]);

const COMMON_BRANCH = 'CSE & ECE';

const PAPER_BRANCHES = Object.freeze([
  ...OFFICIAL_BRANCHES,
  COMMON_BRANCH,
]);

function branchKey(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]/g, '');
}

const ALIASES = new Map();
const QUERY_ALIASES = new Map();

function register(canonical, values) {
  values.forEach(value =>
    ALIASES.set(branchKey(value), canonical)
  );

  QUERY_ALIASES.set(canonical, values);
}

register('CSE', [
  'CSE',
  'Computer Science',
  'Computer Science and Engineering',
]);

register('CSE (AI-ML)', [
  'CSE (AI-ML)',
  'CSE AI ML',
  'CSE AIML',
  'AIML',
  'AI-ML',
  'Computer Science AI ML',
]);

register('Cyber Security', [
  'Cyber Security',
  'CyberSecurity',
  'Cyber',
  'CSE Cyber',
  'CSE Cyber Security',
]);

register('Mathematics and Computing', [
  'Mathematics and Computing',
  'Maths and Computing',
  'MNC',
  'MnC',
  'Mathematics & Computing',
]);

register('ECE', [
  'ECE',
  'Electronics and Communication Engineering',
]);

// Common examination papers.
register(COMMON_BRANCH, [
  'CSE & ECE',
  'ECE & CSE',
  'CSE and ECE',
  'ECE and CSE',
  'CSE/ECE',
  'ECE/CSE',
  'CSE, ECE',
  'ECE, CSE',
  'CSE ECE',
  'ECE CSE',
]);

function normalizeBranch(value) {
  return ALIASES.get(branchKey(value)) || null;
}

function normalizeBranchList(value) {
  if (Array.isArray(value)) {
    return [...new Set(value.flatMap(normalizeBranchList))];
  }

  const raw = String(value || '').trim();

  if (!raw) return [];

  const direct = normalizeBranch(raw);

  // A common paper belongs to both branches.
  if (direct === COMMON_BRANCH) {
    return ['CSE', 'ECE'];
  }

  if (direct) return [direct];

  return [
    ...new Set(
      raw
        .split(/\s*(?:&|\/|,)\s*/)
        .flatMap(part => {
          const branch = normalizeBranch(part);

          if (branch === COMMON_BRANCH) {
            return ['CSE', 'ECE'];
          }

          return branch ? [branch] : [];
        })
    ),
  ];
}

function branchQueryValues(value) {
  const canonical = normalizeBranch(value);

  if (!canonical) return [];

  const values = [
    canonical,
    ...(QUERY_ALIASES.get(canonical) || []),
  ];

  // Common papers appear for students of both branches.
  if (canonical === 'CSE' || canonical === 'ECE') {
    values.push(
      COMMON_BRANCH,
      ...(QUERY_ALIASES.get(COMMON_BRANCH) || [])
    );
  }

  return [...new Set(values)];
}

module.exports = {
  OFFICIAL_BRANCHES,
  PAPER_BRANCHES,
  COMMON_BRANCH,
  normalizeBranch,
  normalizeBranchList,
  branchQueryValues,
};
