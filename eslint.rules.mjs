import { builtinRules } from 'eslint/use-at-your-own-risk';

const numbers = builtinRules.get('no-magic-numbers');
const words = (text) => text.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z]{3,}/g) ?? [];
const FILLER = new Set(['the', 'this', 'that', 'and', 'for', 'with', 'from', 'returns', 'gets', 'sets', 'function', 'class', 'method', 'value']);

/** In `num(props, 'gain', 1e5)` and `value('gain', 1e5)` the key already names the number. */
const namedByKey = ({ parent }) => parent.type === 'CallExpression' && ['num', 'value'].includes(parent.callee.name);

const TAKES_PINS = new Set(['across', 'fixed', 'in', 'out', 'outWord', 'rose', 'word']);

/** Pins go by position: `this.across(context, 2, 3)`, `gate.word(4, 8)`, `out[at + 3]`, `this.slots[4 + index]`. */
const isPosition = ({ value, parent }) => Number.isInteger(value) && (
  (parent.type === 'CallExpression' && TAKES_PINS.has(parent.callee.property?.name ?? parent.callee.name)) ||
  (parent.type === 'BinaryExpression' && parent.operator === '+' && parent.parent.type === 'MemberExpression' && parent.parent.property === parent)
);

export default {
  rules: {
    'no-magic-numbers': {
      meta: numbers.meta,
      create(context) {
        const report = (problem) => {
          if (!namedByKey(problem.node) && !isPosition(problem.node)) {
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
