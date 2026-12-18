// Values that a script gets as a table: objects become tables with the same keys, and arrays sequences.
// NOTE: Null is left out, since it has no value in a Lua table.
export type ScriptValue = string | number | boolean | ScriptValue[] | { [key: string]: ScriptValue };
