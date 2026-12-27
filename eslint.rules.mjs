import { builtinRules } from 'eslint/use-at-your-own-risk';

const numbers = builtinRules.get('no-magic-numbers');
const words = (text) => text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]{3,}/g) ?? [];
const FILLER = new Set(['the', 'this', 'that', 'and', 'for', 'with', 'from', 'returns', 'gets', 'sets', 'function', 'class', 'method', 'value']);

/** In `num(props, 'gain', 1e5)` the key already names the number. */
const namedByKey = ({ parent }) => parent.type === 'CallExpression' && parent.callee.name === 'num';

export default {
  rules: {
    'no-magic-numbers': {
      meta: numbers.meta,
      create(context) {
        const report = (problem) => {
          if (!namedByKey(problem.node)) {
            context.report(problem);
          }
        };

        return numbers.create(Object.create(context, { report: { value: report } }));
      },
    },
    'no-obvious-comment': {
      meta: { type: 'suggestion', schema: [], messages: { obvious: 'This comment only repeats the code below it.' } },
      create({ sourceCode, report }) {
        return {
          Program() {
            for (const comment of sourceCode.getAllComments()) {
              const said = words(comment.value).filter((word) => !FILLER.has(word));
              const code = words(sourceCode.lines[comment.loc.end.line] ?? '');

              if (said.length > 0 && said.every((word) => code.includes(word))) {
                report({ loc: comment.loc, messageId: 'obvious' });
              }
            }
          },
        };
      },
    },
  },
};
