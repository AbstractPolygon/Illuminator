// The worker a subject model runs in (core/subjectmodel.js findSubject): { type: 'find', id, input } answered with { type: 'subject', data } or { type: 'error', message }.
import { runSubjectModel } from './core/subjectmodel.js';

self.onmessage = async ({ data }) => {
  try {
    const out = await runSubjectModel(data.id, data.input);
    self.postMessage({ type: 'subject', data: out }, [out.buffer]);
  } catch (err) {
    // (the runtime throws a bare number when it is out of memory)
    self.postMessage({ type: 'error', message: err && err.message ? err.message : String(err) });
  }
};
