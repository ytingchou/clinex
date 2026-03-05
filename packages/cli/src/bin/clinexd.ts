#!/usr/bin/env -S node --disable-warning=ExperimentalWarning

import process from "node:process";
import { Command } from "commander";
import { ClinexDaemon } from "@clinex/daemon";

const program = new Command();
program
  .name("clinexd")
  .description("Clinex local daemon")
  .option("--socket <path>", "unix socket path")
  .option("--db <path>", "sqlite database path")
  .option("--quiet", "suppress startup log");

program.parse(process.argv);
const options = program.opts<{ socket?: string; db?: string; quiet?: boolean }>();

const daemon = new ClinexDaemon({
  socketPath: options.socket,
  dbPath: options.db
});

const shutdown = async (): Promise<void> => {
  try {
    await daemon.close();
  } finally {
    process.exit(0);
  }
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

await daemon.start();

if (!options.quiet) {
  console.log("clinexd started");
}
