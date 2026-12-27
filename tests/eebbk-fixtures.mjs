import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const runtimeSource = fs.readFileSync("eebbk/gam4988.js", "utf8");
const wasmBytes = new Uint8Array(fs.readFileSync("eebbk/gam4988.wasm"));
const biosBytes = new Uint8Array(Buffer.concat([
  fs.readFileSync("eebbk/gam4988.data.0"),
  fs.readFileSync("eebbk/gam4988.data.1"),
]));

async function createModule(options = {}) {
  const factory = vm.runInThisContext(runtimeSource + ";Gam4988Module");
  return factory({
    instantiateWasm(imports, receive) {
      WebAssembly.instantiate(wasmBytes, imports).then(({ instance }) => receive(instance));
      return {};
    },
    print() {},
    printErr() {},
    ...options,
  });
}

function withWasmBytes(mod, bytes, action) {
  const ptr = mod._malloc(bytes.byteLength);
  try {
    mod.HEAPU8.set(bytes, ptr);
    return action(ptr, bytes.byteLength);
  } finally {
    mod._free(ptr);
  }
}

async function createDictionary(options) {
  const mod = await createModule(options);
  if (mod._web_get_firmware_buffer) {
    const ptr = mod._web_get_firmware_buffer();
    mod.HEAPU8.set(biosBytes, ptr);
    assert.equal(mod._web_init(ptr, biosBytes.length), 0);
  } else {
    assert.equal(withWasmBytes(mod, biosBytes, mod._web_init), 0);
  }
  return mod;
}

function stepDictionaries(count, ...devices) {
  for (let i = 0; i < count; i++) {
    for (const device of devices) device._web_run_frame();
  }
}

function bootDictionaries(...devices) {
  stepDictionaries(240, ...devices);
  devices.forEach(device => device._web_keydown(0x26)); // N at the memory prompt.
  stepDictionaries(1800, ...devices);
  devices.forEach(device => device._web_keydown(0x01)); // 目录
  stepDictionaries(240, ...devices);
}

export { runtimeSource, biosBytes, createModule, withWasmBytes, createDictionary, stepDictionaries, bootDictionaries };
