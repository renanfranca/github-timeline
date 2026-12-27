export const design = {
  'boundary-violation': [
    'The dependency points the wrong way. The timeline domain in `src/timeline` stays pure and never imports `scripts/`, `docs/`, `tests/`, or Node built-ins.',
    'Keep domain rules and types in `src/timeline`, and place filesystem, network, CLI, or browser access in `scripts/timeline/adapters` or `docs/components`.',
    'Pass the data or capability the domain needs as a parameter instead of reaching outward for the tool.',
    'Not this: hiding the import behind a helper, a dynamic import, or a re-export. The dependency still points outward.',
  ],
  'impure-domain': [
    'The timeline domain in `src/timeline` reached for an impure global directly. Code that touches the environment directly becomes harder to test and reuse across Node and the browser.',
    'Ask what the value is *for*. Reading environment variables, printing output, fetching data, or touching the DOM belongs in `scripts/timeline/adapters` or `docs/components`.',
    'Take the data or capability as a parameter in `src/timeline`, and let callers supply the real world or a fake in tests.',
    'Not this: guarding it with a typeof check or wrapping it in a small local function. The dependency survives; you have only made it harder to find.',
  ],
  'nondeterministic-domain': [
    'The timeline domain in `src/timeline` read a clock, timer, or random source, so the same input no longer produces the same output.',
    'Behaviour you cannot pin is behaviour a test cannot protect — and an unpinned assertion is exactly what the behavioral sensor will later report as a surviving mutant.',
    'Time, timers, and randomness are inputs, not ambient facts. Accept an explicit timestamp or instant parameter instead of calling `Date.now()`, `new Date()`, `Temporal.Now`, or `Math.random()`.',
    'Not this: capturing the value once at module load, or asserting within a tolerance. The nondeterminism is still in the domain, now with a wider target.',
  ],
  'mocking-library': [
    "Feathers' argument as a lint rule: hard-to-test code is badly designed code, so mocking pain is design feedback. A mocking library medicates the pain and throws the feedback away.",
    'Write a Fake by hand in `tests/fakes/` that implements the port. If the Fake is awkward to write, the port is wrong — that is the finding, and it is worth more than the test you were about to write.',
    'A Fake you own reads plainly, is reused across tests, and breaks loudly when the interface changes. A mock knows the implementation, so it keeps passing after the implementation is wrong.',
    'Not this: reaching for the mocking library because the collaborator is hard to construct. Hard to construct is the same finding wearing a different hat.',
  ],
}
