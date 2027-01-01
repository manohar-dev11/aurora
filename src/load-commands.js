import { readdir } from 'node:fs/promises';

export async function loadCommands() {
  const commands = new Map();
  const directory = new URL('./commands/', import.meta.url);
  const files = await readdir(directory, { withFileTypes: true });

  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.js')) continue;
    const { data, execute } = await import(new URL(file.name, directory));
    if (!data?.name || typeof data.toJSON !== 'function' || typeof execute !== 'function') {
      throw new Error('Invalid command module.');
    }
    if (commands.has(data.name)) throw new Error('Duplicate command name.');
    commands.set(data.name, { data, execute });
  }
  return commands;
}
