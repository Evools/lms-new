export type QuestionType =
  | "SINGLE"
  | "MULTIPLE"
  | "TEXT"
  | "TRUE_FALSE"
  | "ORDERING"
  | "BLANKS"
  | "CODE"
  | "MATCHING"
  | "NUMERICAL";

export type QuestionOption = string | { left: string; right: string };

export interface QuestionDraft {
  id?: string;
  type: QuestionType;
  questionText: string;
  codeSnippet?: string;
  options: QuestionOption[];
  correctAnswer: string;
  points: number;
}

function cleanBackticks(str: string): string {
  const trimmed = str.trim();
  if (trimmed.startsWith("`") && trimmed.endsWith("`") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function parseQuestionCode(fullText: string): { title: string; code?: string } {
  if (!fullText) return { title: "" };
  const match = fullText.match(/^([\s\S]*?)\n```(?:[a-z]*)\n([\s\S]*?)\n```$/);
  if (match) {
    return { title: match[1].trim(), code: match[2].trim() };
  }
  return { title: fullText };
}

export function extractBlanksFromText(text: string): { templateParts: string[]; blanks: string[] } {
  if (!text) return { templateParts: [""], blanks: [] };
  const regex = /\[(.*?)\]/g;
  const templateParts: string[] = [];
  const blanks: string[] = [];
  let lastIndex = 0;
  let match;

  while ((match = regex.exec(text)) !== null) {
    templateParts.push(text.substring(lastIndex, match.index));
    blanks.push(match[1]);
    lastIndex = regex.lastIndex;
  }
  templateParts.push(text.substring(lastIndex));
  return { templateParts, blanks };
}

export function parseBulkQuestions(rawText: string): QuestionDraft[] {
  if (!rawText.trim()) return [];

  const normalized = rawText.replace(/\r\n/g, "\n");
  const rawLines = normalized.split("\n");

  const questionBlocks: string[] = [];
  let currentBlockLines: string[] = [];
  let inCodeFence = false;

  const hasNumberedQuestions = rawLines.some((l) =>
    /^\s*(\d+[\.\)]|\#\d+|[Qq]\d+[:\.]?)\s+\S/.test(l)
  );

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("```")) {
      inCodeFence = !inCodeFence;
      currentBlockLines.push(line);
      continue;
    }

    if (!inCodeFence) {
      const isNewQuestionStart = hasNumberedQuestions
        ? /^\s*(\d+[\.\)]|\#\d+|[Qq]\d+[:\.]?)\s+\S/.test(line)
        : false;

      if (isNewQuestionStart && currentBlockLines.length > 0) {
        questionBlocks.push(currentBlockLines.join("\n").trim());
        currentBlockLines = [line];
        continue;
      }
    }

    currentBlockLines.push(line);
  }

  if (currentBlockLines.length > 0 && currentBlockLines.some((l) => l.trim())) {
    questionBlocks.push(currentBlockLines.join("\n").trim());
  }

  let finalBlocks = questionBlocks;
  if (!hasNumberedQuestions) {
    finalBlocks = [];
    let tempLines: string[] = [];
    let insideFence = false;
    for (const line of rawLines) {
      const trimmed = line.trim();
      if (trimmed.startsWith("```")) {
        insideFence = !insideFence;
        tempLines.push(line);
        continue;
      }
      if (!insideFence && trimmed === "") {
        if (tempLines.some((l) => l.trim())) {
          finalBlocks.push(tempLines.join("\n").trim());
          tempLines = [];
        }
      } else {
        tempLines.push(line);
      }
    }
    if (tempLines.some((l) => l.trim())) {
      finalBlocks.push(tempLines.join("\n").trim());
    }
  }

  const result: QuestionDraft[] = [];

  for (const block of finalBlocks) {
    if (!block.trim()) continue;

    // 1. Extract code block if present (```lang ... ```)
    let blockWithoutCode = block;
    let codeSnippet: string | undefined = undefined;
    const codeMatch = block.match(/```(?:[a-zA-Z0-9_-]*)\n([\s\S]*?)\n```/);
    if (codeMatch) {
      codeSnippet = codeMatch[1].trim();
      blockWithoutCode = block.replace(/```(?:[a-zA-Z0-9_-]*)\n[\s\S]*?\n```/, "");
    }

    const rawBlockLines = blockWithoutCode
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    if (rawBlockLines.length === 0) continue;

    // 2. Question title
    const firstLine = rawBlockLines[0];
    let questionText = firstLine
      .replace(/^(\d+[\.\)]|\#\d+|[Qq]\d+[:\.]?)\s*/, "")
      .trim();
    if (!questionText) continue;

    // Detect explicit points: [3], (3 балла), [баллы: 3], etc.
    let customPoints: number | undefined = undefined;
    const pointsRegex =
      /(?:\[|\()(?:\s*(?:балл(?:а|ов)?|pts?|points?)?\s*[:=]?\s*(\d+)\s*(?:б|балл(?:а|ов)?|pts?|points?)?|\s*(\d+)\s*(?:б|балл(?:а|ов)?|pts?|points?)\s*)(?:\]|\))/i;
    const pointsMatch = questionText.match(pointsRegex);
    if (pointsMatch) {
      const parsedNum = parseInt(pointsMatch[1] || pointsMatch[2], 10);
      if (!isNaN(parsedNum) && parsedNum > 0) {
        customPoints = parsedNum;
        questionText = questionText.replace(pointsRegex, "").trim();
      }
    }

    const remainingLines = rawBlockLines.slice(1);

    // 3. Check for BLANKS
    const { blanks } = extractBlanksFromText(questionText);
    if (blanks.length > 0 && remainingLines.length === 0) {
      result.push({
        type: "BLANKS",
        questionText,
        options: blanks,
        correctAnswer: JSON.stringify(blanks),
        points: customPoints ?? 2,
      });
      continue;
    }

    // 4. Check for TEXT / Single answer line
    if (
      remainingLines.length === 1 &&
      (remainingLines[0].startsWith("*") ||
        remainingLines[0].startsWith("+") ||
        /^ответ\s*[:=]/i.test(remainingLines[0]))
    ) {
      let ans = remainingLines[0]
        .replace(/^(\*|\+)\s*/, "")
        .replace(/^ответ\s*[:=]\s*/i, "")
        .trim();
      ans = cleanBackticks(ans);
      result.push({
        type: "TEXT",
        questionText,
        ...(codeSnippet ? { codeSnippet } : {}),
        options: [],
        correctAnswer: ans,
        points: customPoints ?? 1,
      });
      continue;
    }

    if (remainingLines.length === 0) {
      if (codeSnippet) {
        result.push({
          type: "CODE",
          questionText,
          codeSnippet,
          options: ["Вариант 1", "Вариант 2"],
          correctAnswer: "Вариант 1",
          points: customPoints ?? 1,
        });
      } else {
        result.push({
          type: "TEXT",
          questionText,
          options: [],
          correctAnswer: "",
          points: customPoints ?? 1,
        });
      }
      continue;
    }

    // 5. Check for MATCHING (Format A: a) ... *a) ...)
    const leftLetterMap = new Map<string, string>();
    const rightLetterMap = new Map<string, string>();
    for (const l of remainingLines) {
      const match = l.match(/^(\*|\+)?\s*\(?([a-zA-Z0-9])\)?[ \.]\s*(.*)$/);
      if (match) {
        const isMarked = !!match[1];
        const key = match[2].toLowerCase();
        const val = cleanBackticks(match[3].trim());
        if (isMarked) rightLetterMap.set(key, val);
        else leftLetterMap.set(key, val);
      }
    }

    const isMatchingFormatA =
      leftLetterMap.size >= 2 &&
      rightLetterMap.size >= 2 &&
      [...leftLetterMap.keys()].some((k) => rightLetterMap.has(k));

    if (isMatchingFormatA) {
      const pairs: Array<{ left: string; right: string }> = [];
      const map: Record<string, string> = {};
      for (const [key, leftVal] of leftLetterMap.entries()) {
        const rightVal = rightLetterMap.get(key) || "";
        pairs.push({ left: leftVal, right: rightVal });
        map[leftVal] = rightVal;
      }
      result.push({
        type: "MATCHING",
        questionText,
        options: pairs,
        correctAnswer: JSON.stringify(map),
        points: customPoints ?? 2,
      });
      continue;
    }

    // Check for MATCHING (Format B: arrows ->, ➔, =>, →, :, =)
    const matchingArrowLines = remainingLines.filter((l) => {
      const withoutBullet = l.replace(/^(\*|\+)?\s*\(?[a-zA-Z0-9]\)?[\.\)]\s*/, "");
      return /(?:->|➔|→|=>|\s+:\s+|\s+=\s+)/.test(withoutBullet);
    });
    if (
      matchingArrowLines.length >= 2 &&
      matchingArrowLines.length === remainingLines.length
    ) {
      const pairs: Array<{ left: string; right: string }> = [];
      const map: Record<string, string> = {};
      for (const l of remainingLines) {
        const withoutBullet = l
          .replace(/^(\*|\+)\s*/, "")
          .replace(/^\(?[a-zA-Z0-9]\)?[ \.]\s*/, "")
          .trim();
        const parts = withoutBullet.split(/(?:->|➔|→|=>|\s+:\s+|\s+=\s+)/);
        if (parts.length >= 2) {
          const left = cleanBackticks(parts[0].trim());
          const right = cleanBackticks(parts.slice(1).join(":").trim());
          if (left && right) {
            pairs.push({ left, right });
            map[left] = right;
          }
        }
      }
      if (pairs.length >= 2) {
        result.push({
          type: "MATCHING",
          questionText,
          options: pairs,
          correctAnswer: JSON.stringify(map),
          points: customPoints ?? 2,
        });
        continue;
      }
    }

    // Parse options lines
    interface ParsedOpt {
      text: string;
      isCorrect: boolean;
    }
    const parsedOptions: ParsedOpt[] = [];

    for (const optLine of remainingLines) {
      let isCorrect = false;
      let cleanOpt = optLine;

      if (cleanOpt.startsWith("*") || cleanOpt.startsWith("+")) {
        isCorrect = true;
        cleanOpt = cleanOpt.substring(1).trim();
      }

      cleanOpt = cleanOpt
        .replace(/^(\([a-zA-Z0-9\*\+]\)|\[[xX \*\+]\]|[a-zA-Z0-9][\.\)]|\-|\•)\s*/, "")
        .trim();

      if (
        cleanOpt.endsWith("*") ||
        cleanOpt.endsWith("(+)") ||
        cleanOpt.endsWith("(верно)") ||
        cleanOpt.endsWith("(правильно)")
      ) {
        isCorrect = true;
        cleanOpt = cleanOpt.replace(/(\*|\(\+\)|\(верно\)|\(правильно\))$/, "").trim();
      }

      cleanOpt = cleanBackticks(cleanOpt);

      if (cleanOpt) {
        parsedOptions.push({ text: cleanOpt, isCorrect });
      }
    }

    const optionsList = parsedOptions.map((o) => o.text);
    const correctOptionsList = parsedOptions.filter((o) => o.isCorrect).map((o) => o.text);

    // 6. Check for TRUE_FALSE
    const lowerOptions = optionsList.map((o) => o.toLowerCase());
    const isTrueFalse =
      optionsList.length === 2 &&
      ((lowerOptions.includes("верно") && lowerOptions.includes("неверно")) ||
        (lowerOptions.includes("да") && lowerOptions.includes("нет")) ||
        (lowerOptions.includes("true") && lowerOptions.includes("false")));

    if (isTrueFalse) {
      const correctVal = correctOptionsList[0] || optionsList[0];
      result.push({
        type: "TRUE_FALSE",
        questionText,
        options: optionsList,
        correctAnswer: correctVal,
        points: customPoints ?? 1,
      });
      continue;
    }

    // 7. Check for ORDERING
    const isOrderingTitle = /расставьте|порядок|последовательност|order/i.test(questionText);
    const isMultipleTitle =
      /выберите|все правильные|множественн|отметьте|вариант(ы|ов)/i.test(questionText);
    const isAllMarkedWithStar =
      !isMultipleTitle &&
      optionsList.length >= 2 &&
      parsedOptions.every((o) => o.isCorrect) &&
      remainingLines.every((l) => l.startsWith("*") || l.startsWith("+"));

    if (isOrderingTitle || isAllMarkedWithStar) {
      result.push({
        type: "ORDERING",
        questionText,
        options: optionsList,
        correctAnswer: JSON.stringify(optionsList),
        points: customPoints ?? 2,
      });
      continue;
    }

    // 8. Check for CODE
    if (codeSnippet) {
      const correctVal = correctOptionsList[0] || optionsList[0] || "";
      result.push({
        type: "CODE",
        questionText,
        codeSnippet,
        options: optionsList,
        correctAnswer: correctVal,
        points: customPoints ?? 1,
      });
      continue;
    }

    // 9. MULTIPLE vs SINGLE
    if (correctOptionsList.length > 1) {
      result.push({
        type: "MULTIPLE",
        questionText,
        options: optionsList,
        correctAnswer: JSON.stringify(correctOptionsList),
        points: customPoints ?? 2,
      });
    } else if (correctOptionsList.length === 1) {
      result.push({
        type: "SINGLE",
        questionText,
        options: optionsList,
        correctAnswer: correctOptionsList[0],
        points: customPoints ?? 1,
      });
    } else if (optionsList.length > 0) {
      result.push({
        type: "SINGLE",
        questionText,
        options: optionsList,
        correctAnswer: optionsList[0] || "",
        points: customPoints ?? 1,
      });
    }
  }

  return result;
}
