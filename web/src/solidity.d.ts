declare module 'highlightjs-solidity' {
  import type { LanguageFn } from 'highlight.js';
  const grammars: { solidity: LanguageFn; yul: LanguageFn };
  export default grammars;
}
