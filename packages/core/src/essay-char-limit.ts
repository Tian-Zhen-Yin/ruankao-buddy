export const ESSAY_ABSTRACT_LIMIT = 300;
export const ESSAY_BODY_LIMIT = 2500;

export interface EssayCharLimitInput {
  abstractText: string;
  bodyText: string;
}

export interface EssayCharLimitResult {
  abstractChars: number;
  abstractLimit: number;
  abstractOk: boolean;
  abstractOverflow: number;
  bodyChars: number;
  bodyLimit: number;
  bodyOk: boolean;
  bodyOverflow: number;
  paragraphCount: number;
  warnings: string[];
}

/**
 * 机考论文字符数硬限纯函数校验（开源社区版与商业版共用）：
 * - 摘要硬限 300 字符（含标点与空白裁剪后的 Unicode 字符数）
 * - 正文硬限 2500 字符
 */
export function checkEssayCharLimits(input: EssayCharLimitInput): EssayCharLimitResult {
  const abstractNorm = (input.abstractText ?? "").trim();
  const bodyNorm = (input.bodyText ?? "").trim();
  const abstractChars = Array.from(abstractNorm).length;
  const bodyChars = Array.from(bodyNorm).length;
  const paragraphs = bodyNorm
    ? bodyNorm.split(/\r?\n\s*\r?\n|\r?\n/).filter((p) => p.trim().length > 0)
    : [];
  const paragraphCount = paragraphs.length;

  const warnings: string[] = [];
  if (abstractChars > ESSAY_ABSTRACT_LIMIT) {
    warnings.push(`摘要超出机考硬限 ${abstractChars - ESSAY_ABSTRACT_LIMIT} 字（当前 ${abstractChars}/${ESSAY_ABSTRACT_LIMIT}）`);
  } else if (abstractChars > 295) {
    warnings.push(`摘要接近 300 字硬限（当前 ${abstractChars}），建议控制在 295 字以内`);
  }
  if (bodyChars > ESSAY_BODY_LIMIT) {
    warnings.push(`正文超出机考硬限 ${bodyChars - ESSAY_BODY_LIMIT} 字（当前 ${bodyChars}/${ESSAY_BODY_LIMIT}）`);
  } else if (bodyChars > 2450) {
    warnings.push(`正文接近 2500 字硬限（当前 ${bodyChars}），建议控制在 2450 字以内`);
  }
  if (bodyChars > 0 && bodyChars < 1800) {
    warnings.push(`正文偏短（当前 ${bodyChars} 字），建议不少于 2000 字以保证论述充分`);
  }

  return {
    abstractChars,
    abstractLimit: ESSAY_ABSTRACT_LIMIT,
    abstractOk: abstractChars <= ESSAY_ABSTRACT_LIMIT,
    abstractOverflow: Math.max(0, abstractChars - ESSAY_ABSTRACT_LIMIT),
    bodyChars,
    bodyLimit: ESSAY_BODY_LIMIT,
    bodyOk: bodyChars <= ESSAY_BODY_LIMIT,
    bodyOverflow: Math.max(0, bodyChars - ESSAY_BODY_LIMIT),
    paragraphCount,
    warnings
  };
}
