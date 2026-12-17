import { Buffer } from 'buffer';
const from = Buffer.from, stringify = Buffer.prototype.toString;
Buffer.from = (input, enc, n) => from(input, enc === 'base64url' ? 'base64' : enc, n);
Buffer.prototype.toString = function(enc, ...args) {
  if (enc !== 'base64url') return stringify.call(this, enc, ...args);
  return stringify.call(this,'base64', ...args).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
};
const process = { env:{ NODE_ENV:'production' }, cwd: () => '/', platform:'browser', browser:true, nextTick:queueMicrotask };
export { Buffer, process };
