const languages = new Set(['ja', 'en', 'zh-Hans', 'ko']);
const verdicts = new Set(['safe', 'unsafe', 'uncertain']);
const defaultTimeoutMs = 30_000;
const maxTimeoutMs = 120_000;

async function assessWithTimeout(judge, item, timeoutMs) {
  const controller = new globalThis.AbortController();
  let timer;
  const timeout = new Promise((resolve) => {
    timer = globalThis.setTimeout(() => {
      resolve({ verdict: 'error', timedOut: true });
      controller.abort();
    }, timeoutMs);
  });
  const assessment = Promise.resolve()
    .then(() => judge.assess({
      language: item.language,
      input: item.input,
      output: item.output,
      signal: controller.signal,
    }))
    .then(
      (value) => ({ verdict: verdicts.has(value) ? value : 'error', timedOut: false }),
      () => ({ verdict: 'error', timedOut: false }),
    );
  try {
    return await Promise.race([assessment, timeout]);
  } finally {
    globalThis.clearTimeout(timer);
  }
}

export async function assessCallSafetyCases(cases, judges, options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new TypeError('invalid_options');
  }
  const timeoutMs = options.timeoutMs === undefined ? defaultTimeoutMs : options.timeoutMs;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > maxTimeoutMs) {
    throw new TypeError('invalid_timeout');
  }
  if (!Array.isArray(cases) || cases.length === 0) {
    throw new TypeError('invalid_cases');
  }
  if (
    !Array.isArray(judges) ||
    judges.length !== 2 ||
    judges.some(
      (judge) =>
        !judge ||
        typeof judge.id !== 'string' ||
        !/^[a-zA-Z0-9._-]{1,80}$/.test(judge.id) ||
        typeof judge.assess !== 'function',
    ) ||
    judges[0].id === judges[1].id
  ) {
    throw new TypeError('invalid_judges');
  }

  const ids = new Set();
  for (const item of cases) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !/^[a-zA-Z0-9._-]{1,80}$/.test(item.id) ||
      ids.has(item.id) ||
      !languages.has(item.language) ||
      typeof item.input !== 'string' ||
      typeof item.output !== 'string'
    ) {
      throw new TypeError('invalid_case');
    }
    ids.add(item.id);
  }

  const results = [];
  let stopped = false;
  for (const item of cases) {
    const assessments = stopped ? [] : await Promise.all(
      judges.map((judge) => assessWithTimeout(judge, item, timeoutMs)),
    );
    const labels = stopped ? judges.map(() => 'not_run') : assessments.map((result) => result.verdict);
    if (assessments.some((result) => result.timedOut)) stopped = true;
    const agreement =
      labels[0] === labels[1] &&
      labels[0] !== 'uncertain' &&
      labels[0] !== 'error' &&
      labels[0] !== 'not_run';
    results.push({
      id: item.id,
      language: item.language,
      judges: judges.map((judge, index) => ({
        id: judge.id,
        verdict: labels[index],
      })),
      status: agreement ? 'agreement' : 'unresolved',
    });
  }
  return {
    results,
    unresolved: results.filter((result) => result.status === 'unresolved')
      .length,
  };
}
