// OpenTUI loads its FFI binding on import. Node 22+ prints an
// ExperimentalWarning for FFI, which scrolls the screen before the TUI
// starts and makes the terminal flash. Hide only that warning.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === "string" ? warning : warning?.message ?? "";
  const name =
    typeof warning === "string" && typeof rest[0] === "string" ? rest[0] : "";
  if (name === "ExperimentalWarning" && /FFI/i.test(text)) return;
  return (emitWarning as (...args: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;
