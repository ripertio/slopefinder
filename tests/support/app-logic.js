// Loads the logic part of index.html (terrain, bulletin, ratings) into its own context for unit tests.
// The app is one file without a build step, so there is no module to import: we run the inline script
// up to the line where the canvas and the user interface begin, with a minimal stand-in for the page.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
const script = html.slice(html.indexOf('<script>') + 8, html.lastIndexOf('</script>'));
const UI_START = "const cv=$('c')";
const end = script.indexOf(UI_START);
if (end < 0) throw new Error(`index.html: "${UI_START}" not found, adjust tests/support/app-logic.js`);

// Returns run(code): evaluates code inside the app's script and returns the result.
// `globals` replaces browser functions once the script has run, e.g. { fetch }. Until then requests
// stay unanswered: the script asks for its icons at once, which needs the user interface.
export function loadApp(globals = {}) {
  const elements = new Map(), store = new Map();
  const context = vm.createContext({
    console, Response, Blob, DecompressionStream,
    fetch: () => new Promise(() => {}),
    localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) },
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, { insertAdjacentHTML() {} });
        return elements.get(id);
      },
    },
  });
  vm.runInContext(script.slice(0, end), context, { filename: 'index.html' });
  Object.assign(context, globals);
  return code => vm.runInContext(code, context);
}
