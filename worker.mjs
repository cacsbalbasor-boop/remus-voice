import { handle } from './engine.mjs';
let turn = Promise.resolve();
onmessage = e => { const m = e.data; if (m.do === 'stop') handle(m, postMessage); else turn = turn.then(() => handle(m, x => postMessage(x))); };
postMessage({ here:true });
