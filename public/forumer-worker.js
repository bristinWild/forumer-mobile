/* global importScripts, createForumerEngine */
// Runs the WASM build of forumer_core off the page thread. Proof of work
// stays in this worker so the laptop page can still paint while a comment is stamped.
importScripts("/forumer-engine.js");

const ready = createForumerEngine();

function invoke(mod, request) {
  const size = mod.lengthBytesUTF8(request) + 1;
  const ptr = mod._malloc(size);
  try {
    mod.stringToUTF8(request, ptr, size);
    return mod.UTF8ToString(mod._forumer_call(ptr));
  } finally {
    mod._free(ptr);
  }
}

self.onmessage = (event) => {
  const id = event.data && event.data.id;
  const request = event.data && event.data.request;
  ready.then(
    (mod) => {
      try {
        self.postMessage({ id, text: invoke(mod, request) });
      } catch (error) {
        self.postMessage({
          id,
          error: error && error.message ? error.message : "The Forumer engine could not read that.",
        });
      }
    },
    (error) => {
      self.postMessage({
        id,
        error: error && error.message ? error.message : "The Forumer engine did not start.",
      });
    },
  );
};
