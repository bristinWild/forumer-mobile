import { existsSync } from "node:fs";
import { Module } from "node:module";
import { dirname, resolve } from "node:path";
import { ForumerError } from "./errors.ts";

type Binding = {
  call(request: string): string;
  callAsync(request: string): Promise<string>;
};

let binding: Binding | null = null;

function engineFile(): string {
  const fromEnv = process.env.FORUMER_ENGINE;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  const script = process.argv[1];
  if (script) {
    const beside = resolve(dirname(script), "libforumer_engine.so");
    if (existsSync(beside)) return beside;
  }
  const dev = resolve("native/build/forumer_engine.node");
  if (existsSync(dev)) return dev;
  throw new ForumerError(
    "The Forumer engine is not on this device. It is lib/forumer_core from https://github.com/bristinWild/forumer.",
    500,
  );
}

function load(): Binding {
  if (binding) return binding;
  const filename = engineFile();
  const loaded = new Module(filename);
  loaded.filename = filename;
  const modulePaths = Module as unknown as { _nodeModulePaths?: (from: string) => string[] };
  loaded.paths = modulePaths._nodeModulePaths?.(dirname(filename)) ?? [];
  process.dlopen(loaded, filename);
  const exports = loaded.exports as Partial<Binding>;
  if (typeof exports.call !== "function" || typeof exports.callAsync !== "function") {
    throw new ForumerError("The Forumer engine did not start.", 500);
  }
  binding = exports as Binding;
  return binding;
}

function read(raw: string): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ForumerError("The Forumer engine could not read that.", 500);
  }
  if (!parsed || typeof parsed !== "object") throw new ForumerError("The Forumer engine could not read that.", 500);
  const record = parsed as Record<string, unknown>;
  if (record.ok !== true) {
    const message = typeof record.error === "string" ? record.error : "The Forumer engine rejected that.";
    const status = typeof record.status === "number" ? record.status : 400;
    throw new ForumerError(message, status);
  }
  return record;
}

export function call(op: string, input: Record<string, unknown> = {}): Record<string, unknown> {
  return read(load().call(JSON.stringify({ op, ...input })));
}

export async function callAsync(op: string, input: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  return read(await load().callAsync(JSON.stringify({ op, ...input })));
}
