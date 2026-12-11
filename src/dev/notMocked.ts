/**
 * Rust commands the mock backend deliberately does not answer, each with why.
 * commandParity.test.ts fails on a command that is neither answered by the
 * mock nor listed here, and on an entry here that the mock answers or Rust
 * no longer has. A missing answer is otherwise found only when a test happens
 * to press the button, as "mock backend: no handler for …".
 */
export const NOT_MOCKED: Readonly<Record<string, string>> = {
  process_stats:
    'Self-test only (selftest.ts), which runs in the real app; the mock answers selftest_plan with no plan.',
  read_rate:
    'Self-test only: measures reading a real file from disk, which the mock has no disk for.',
  selftest_finish:
    'Self-test only: writes the report beside the real app; the mock never starts a self-test.',
};
