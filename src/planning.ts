// Require the quote itself to express a change of plan. A reference to an
// unexpected test result, for example, says nothing about how work was planned.
const signals = [
  /\b(?:unplanned|unscheduled|outside (?:of )?(?:the |our )?(?:original )?plan|not (?:in |on |part of )?(?:the |our )?(?:original )?plan(?:ned)?)\b/iu,
  /\b(?:change of plans?|(?:changed?|changing) (?:the |our )?plans?)\b/iu,
  /\bunexpected (?:request|task|work|outage|incident|emergency|interruption|assignment|issue)\b/iu,
  /(?<!\p{L})(?:внепланов\p{L}*|незапланирован\p{L}*|вне плана|не (?:входил\p{L}* в план|планировал\p{L}*|по плану))(?!\p{L})/iu,
  /(?<!\p{L})(?:(?:изменени\p{L}*|смена) планов|(?:меня\p{L}*|изменили|поменяли) план(?:ы)?)(?!\p{L})/iu,
  /(?<!\p{L})неожидан\p{L}* (?:задач|запрос|инцидент|сбой|авари|просьб|поручени)\p{L}*/iu,
];
const uncertain =
  /\b(?:not|isn['’]t|wasn['’]t|never|no|if|whether|possibly|maybe|hypothetical)\b|(?<!\p{L})(?:не|нет|если|возможно|гипотетически)(?!\p{L})/iu;

export function supportsUnplanned(text: string, quote: string) {
  const signal = signals.find((pattern) => pattern.test(quote));
  if (!signal) return false;
  const start = text.indexOf(quote);
  if (start < 0 || text.indexOf(quote, start + 1) !== -1) return false;
  const before = text
    .slice(0, start)
    .split(/[.!?;\n]/)
    .at(-1)!;
  const after = text.slice(start + quote.length).match(/^[^.!?;\n]*[.!?]?/)![0];
  const sentence = before + quote + after;
  return (
    signal.test(sentence) &&
    !sentence.includes("?") &&
    !uncertain.test(before + quote.replace(signal, "") + after)
  );
}
