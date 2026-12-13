# Parallel todos

Read this file at step 16, when a wave holds two or more todos.

## What `Owns` says

`- Owns: <entries>` is an optional todo field, written after `References`. It lists every path the todo writes, backticked and comma-separated. An entry is a file path, a directory ending in `/`, or a glob with `*`.

```markdown
- References: `src/report/send.ts:12-40`
- Owns: `src/report/send.ts`, `src/report/send.test.ts`
```

Two entries overlap when they are equal, when one is a directory that holds the other, or when either is a glob that matches the other or shares its fixed prefix, the part before its first `*`. A doubt counts as an overlap.

## When to declare it

- Declare it on every todo of a wave with two or more todos, when each todo writes its own files. The builder may then run up to three of them at once. One todo of the wave without the field keeps the whole wave serial.
- Name every path the todo writes: source, tests, docs, the changelog, and a skill's version line. Two todos that write one shared file, such as a changelog, overlap: put one in a later wave, or leave the field off both.
- Prefer exact files to a directory, and a directory to a glob. A wide entry overlaps more and keeps the wave serial.
- Leave it off a wave of one todo. It changes nothing there.
- Never add it to an older plan: a plan without the field builds one todo at a time, as before.

## What the validator says

Each wave where two todos overlap gets one gap, `Owns overlap in wave <n>: T<a> and T<b> at <entries>`. It is advice, never an error, and it never changes the verdict. Fix it by narrowing an entry, or by moving one todo to a later wave.
