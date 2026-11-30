// The lexical rules `.sprite`, `.palette` and `.tiles` files share (README "Text formats"):
// statements at column 0, blocks indented deeper (exactly one indentation a block), `# `
// comments, blank lines skipped, tokens split on spaces (a `"..."` part may hold spaces,
// with JSON escapes). Errors are `<code> <file>:<line>:<col>: <message>`, the first only.

import { CommandError } from "./output.ts";

export interface Token {
  text: string;
  /** 1-based column of the token's first character. */
  col: number;
}

export interface Line {
  file: string;
  /** 1-based. */
  line: number;
  indent: number;
  tokens: Token[];
  /** The line's text after its indentation, comment removed (for grids). */
  rest: string;
  children: Line[];
}

/** Where an error points: a line, and a column on it (default the line's first token). */
export function at(code: string, l: { file: string; line: number }, col: number, message: string): CommandError {
  return new CommandError(code, `${l.file}:${l.line}:${col}: ${message}`);
}

/** The line's text with a comment removed: `#` then a space or the end, at the start or after whitespace. */
function stripComment(text: string): string {
  const m = text.match(/(^|\s)#(\s|$)/);
  return m ? text.slice(0, m.index! + m[1].length) : text;
}

function tokenize(code: string, file: string, line: number, text: string, offset: number): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] === " ") {
      i++;
      continue;
    }
    const start = i;
    let s = "";
    while (i < text.length && text[i] !== " ") {
      if (text[i] === '"') {
        // A quoted part: up to the closing quote, JSON escapes inside.
        let j = i + 1;
        while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
        if (j >= text.length) throw at(code, { file, line }, offset + i + 1, "unclosed quote");
        try {
          s += JSON.parse(text.slice(i, j + 1));
        } catch {
          throw at(code, { file, line }, offset + i + 1, "bad escape in a quoted string");
        }
        i = j + 1;
      } else s += text[i++];
    }
    out.push({ text: s, col: offset + start + 1 });
  }
  return out;
}

/** Parses a file's text into statement trees (blocks are `children`). */
export function lex(code: string, file: string, text: string): Line[] {
  const roots: Line[] = [];
  // Open blocks, innermost last: the lines whose children are being read.
  const stack: { indent: number; lines: Line[] }[] = [{ indent: 0, lines: roots }];
  let last: Line | null = null;
  const rows = text.split(/\r?\n/);
  for (let n = 0; n < rows.length; n++) {
    const raw = rows[n];
    const tab = raw.indexOf("\t");
    if (tab >= 0) throw at(code, { file, line: n + 1 }, tab + 1, "tabs aren't allowed (indent with spaces)");
    const body = stripComment(raw).trimEnd();
    if (body.trim() === "") continue;
    const indent = body.length - body.trimStart().length;
    const pos = { file, line: n + 1 };
    let top = stack[stack.length - 1];
    if (indent > top.indent) {
      // Deeper: the first line of a block under the previous line.
      if (!last || last.indent !== top.indent || (top.lines.length && top.lines[top.lines.length - 1] !== last)) {
        throw at(code, pos, indent + 1, "unexpected indentation");
      }
      if (last.children.length) throw at(code, pos, indent + 1, "indentation doesn't match its block");
      stack.push({ indent, lines: last.children });
      top = stack[stack.length - 1];
    } else {
      while (indent < top.indent) {
        stack.pop();
        top = stack[stack.length - 1];
      }
      if (indent !== top.indent) throw at(code, pos, indent + 1, "indentation doesn't match any open block");
    }
    const rest = body.slice(indent);
    const line: Line = { file, line: n + 1, indent, tokens: tokenize(code, file, n + 1, rest, indent), rest, children: [] };
    top.lines.push(line);
    last = line;
  }
  return roots;
}

/** Reads a text file; `unknown-file` when it's missing. */
export async function readText(path: string): Promise<string> {
  try {
    return await Deno.readTextFile(path);
  } catch (e) {
    if (e instanceof Deno.errors.NotFound) throw new CommandError("unknown-file", `no such file: ${path}`);
    throw e;
  }
}

// --- token parsers: each throws a positioned error -------------------------------------

export function int(code: string, l: Line, t: Token, what: string): number {
  if (!/^-?\d+$/.test(t.text)) throw at(code, l, t.col, `${what}: expected a whole number, got "${t.text}"`);
  return Number(t.text);
}

export function point(code: string, l: Line, t: Token, what = "point"): [number, number] {
  const m = t.text.match(/^(-?\d+),(-?\d+)$/);
  if (!m) throw at(code, l, t.col, `${what}: expected X,Y, got "${t.text}"`);
  return [Number(m[1]), Number(m[2])];
}

export function size(code: string, l: Line, t: Token, what = "size"): [number, number] {
  const m = t.text.match(/^(\d+)x(\d+)$/);
  if (!m || Number(m[1]) === 0 || Number(m[2]) === 0) throw at(code, l, t.col, `${what}: expected WxH, got "${t.text}"`);
  return [Number(m[1]), Number(m[2])];
}

/** A comma-separated list of numbers (at least `min`). */
export function numbers(code: string, l: Line, t: Token, what: string, min: number): number[] {
  const parts = t.text.split(",");
  if (parts.length < min || parts.some((p) => !/^-?\d+(\.\d+)?$/.test(p))) {
    throw at(code, l, t.col, `${what}: expected ${min}${min > 1 ? " or more" : ""} comma-separated numbers, got "${t.text}"`);
  }
  return parts.map(Number);
}

/** A token's column, or the line's first token's when there is none. */
export function colOf(l: Line, t?: Token): number {
  return t?.col ?? l.tokens[0]?.col ?? l.indent + 1;
}

/** Resolves a path written in a file: `res://…` under the project, else relative to the file's folder. */
export function filePathFrom(file: string, path: string, project: string): string {
  if (path.startsWith("res://")) return `${project}/${path.slice("res://".length)}`;
  if (path.startsWith("/")) return path;
  const dir = file.includes("/") ? file.slice(0, file.lastIndexOf("/")) : ".";
  return `${dir}/${path}`;
}

export const NAME = /^[a-z0-9_-]+$/;
