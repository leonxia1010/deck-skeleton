import { copyFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { REPO, spawn } from "../tests/harness.ts";

const crate = join(REPO, "native", "raster");
const target = "wasm32-unknown-unknown";
const cargoHome = process.env.CARGO_HOME ?? join(homedir(), ".cargo");
const rustflags = [
  `--remap-path-prefix=${join(cargoHome, "registry", "src")}=/cargo`,
  `--remap-path-prefix=${crate}=/crate`,
].join(" ");
const done = spawn(["cargo", "build", "--release", "--locked", "--target", target], crate, {
  ...process.env,
  RUSTFLAGS: rustflags,
});
if (done.code !== 0) throw new Error(`cargo build 失败：${done.err || done.out}`);
const output = join(REPO, "src", "pptx", "raster.wasm");
copyFileSync(join(crate, "target", target, "release", "deck_raster.wasm"), output);
const bytes = await Bun.file(output).bytes();
if (new TextDecoder("latin1").decode(bytes).includes(homedir()))
  throw new Error("wasm 里还有本机路径");
console.log(`出了 ${output}，sha256 ${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`);
