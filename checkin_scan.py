#!/usr/bin/env python3
"""Control check-in scanner for the QUESTIONS doc (run with python3 -I).

Usage: python3 -I checkin_scan.py <read_file_content JSON> <checkin-state.json> [--commit]

- Writes the whole new tail (since the saved offset) to new_tail.txt next to the
  state file, so it can be read in full. Never truncate it.
- Prints every action line in the new tail: VERDICT, READY TO PUSH, QUESTION,
  START, STOP and the rest, with their character offsets.
- Prints every QUESTION in the whole doc since 16 Dec 00:00 that has no later
  ANSWER for the same ID and was not marked handled in the state file.
- With --commit, saves the new offset (the doc length at this read).
"""
import json
import os
import re
import sys

ACTION = re.compile(
    r"(VERDICT:|READY TO PUSH|READY FOR PRE-REVIEW|PRE-REVIEW CLEAR|PRE-REVIEW FINDINGS|"
    r"PENDING QUESTION|QUESTION [A-Za-z0-9#-]+|QUESTION SETUP|START:|STOP REQUEST|STOP APPROVED|"
    r"RESULT|RECOVERY|DELIVERED|HANDOFF|ACK|BLOCKED|ORDER R-)")
QUESTION = re.compile(r"(?:PENDING )?QUESTION ([A-Za-z0-9][A-Za-z0-9#.-]*)")


def clean(s):
    return s.replace("\\#", "#").replace("\\_", "_").replace("\\[", "[").replace("\\]", "]").replace("\\!", "!")


def main():
    doc_path, state_path = sys.argv[1], sys.argv[2]
    commit = "--commit" in sys.argv[3:]
    text = clean(json.load(open(doc_path))["fileContent"])
    state = json.load(open(state_path))
    off = state.get("questions_offset")
    if not isinstance(off, int) or off > len(text):
        marker = state.get("questions_marker") or ""
        i = text.rfind(marker) if marker else -1
        off = i if i >= 0 else max(0, len(text) - 20000)
    tail = text[off:]
    out = os.path.join(os.path.dirname(os.path.abspath(state_path)), "new_tail.txt")
    open(out, "w").write(tail)
    print(f"doc length {len(text)}; new tail {len(tail)} chars from offset {off}; full text in {out}")
    print("== action lines in the new tail (act on every one) ==")
    for line in tail.splitlines():
        s = line.strip()
        if s and ACTION.search(s[:200]) and not s.startswith("CONTROL"):
            print("  " + s[:240])
    # unanswered questions since the 16 Dec work began
    start = text.find("START: wave 2 · Agent: chat-615930#3vsv")
    scope = text[start:] if start >= 0 else text
    handled = set(state.get("handled_questions", []))
    print("== QUESTION lines with no later ANSWER (answer or mark handled) ==")
    for m in QUESTION.finditer(scope):
        qid = m.group(1).rstrip(".:")
        line_start = scope.rfind("\n", 0, m.start()) + 1
        line = scope[line_start:scope.find("\n", m.start())].strip()
        if line.startswith("CONTROL") or "ANSWER" in line[:20]:
            continue
        key = f"{qid}@{start + m.start() if start >= 0 else m.start()}"
        later = scope[m.end():]
        if re.search(r"ANSWER[^\n]{0,40}" + re.escape(qid.split("#")[0]), later) or key in handled:
            continue
        print(f"  [{key}] {line[:200]}")
    if commit:
        state["questions_offset"] = len(text)
        json.dump(state, open(state_path, "w"), indent=1)
        print(f"offset saved: {len(text)}")


if __name__ == "__main__":
    main()
