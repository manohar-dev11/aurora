export function parseMessageCommand(content, prefix, botId) {
  const text = content.trim();
  const mention = new RegExp(`<@!?${botId}>`);
  const match = mention.exec(text);
  const startsWithMention = match?.index === 0;
  let input;

  if (startsWithMention) input = text.slice(match[0].length).trimStart();
  else if (prefix && text.startsWith(prefix)) input = text.slice(prefix.length).trimStart();

  const command = input?.match(/^(\S+)(?:\s+([\s\S]+))?$/);
  return { mentioned: Boolean(match), name: command?.[1].toLowerCase(), query: command?.[2] ?? '' };
}
