/*
 * Copyright (c) 2025, Salesforce, Inc.
 * SPDX-License-Identifier: Apache-2
 * For full license text, see the license.txt file in the repo root or http://www.apache.org/licenses/LICENSE-2.0
 */
/**
 * Exact decimal values for exported numbers (quantities, prices, attribute
 * bounds), so that "1", "1.0" and "1e0" compare equal and no value is rounded
 * through binary floating point.
 *
 * @internal
 */
import {strip} from './compat.js';

/** A finite decimal: coefficient × 10^exponent. */
export interface Decimal {
  coefficient: bigint;
  exponent: number;
}

const DECIMAL = /^([+-]?)(?:(\d+)(?:\.(\d*))?|\.(\d+))(?:[eE]([+-]?\d+))?$/;

const DECIMAL_DIGIT = /^\p{Nd}$/u;

/** The ASCII form of a Unicode decimal digit: its offset within the run of ten consecutive digits it belongs to. */
function asciiDigit(char: string): string {
  const code = char.codePointAt(0)!;
  let start = code;
  while (DECIMAL_DIGIT.test(String.fromCodePoint(start - 1))) start -= 1;
  return String((code - start) % 10);
}

/**
 * Parses a decimal literal (optional sign, digits with an optional fraction,
 * optional exponent). Returns null for anything else, including infinities and NaN.
 *
 * Like Python's Decimal, it ignores surrounding whitespace and underscores and accepts digits of any script.
 */
export function parseDecimal(input: string): Decimal | null {
  const stripped = strip(input.replaceAll('_', ''));
  const text = /^[\u0000-\u007F]*$/.test(stripped)
    ? stripped
    : stripped.replaceAll(/\p{Nd}/gu, (char) => asciiDigit(char));
  const match = text.match(DECIMAL);
  if (!match) return null;
  const [, sign, whole, fractionAfterWhole, fractionOnly, exponentText] = match;
  const fraction = fractionAfterWhole ?? fractionOnly ?? '';
  const digits = `${whole ?? ''}${fraction}` || '0';
  let coefficient = BigInt(digits);
  if (sign === '-') coefficient = -coefficient;
  const exponent = (exponentText ? Number(exponentText) : 0) - fraction.length;
  if (!Number.isSafeInteger(exponent)) return null;
  return {coefficient, exponent};
}

function normalize(value: Decimal): Decimal {
  if (value.coefficient === 0n) return {coefficient: 0n, exponent: 0};
  let {coefficient, exponent} = value;
  while (coefficient % 10n === 0n) {
    coefficient /= 10n;
    exponent += 1;
  }
  return {coefficient, exponent};
}

/** -1, 0 or 1. */
export function compareDecimal(a: Decimal, b: Decimal): number {
  const left = normalize(a);
  const right = normalize(b);
  const signLeft = left.coefficient === 0n ? 0 : left.coefficient < 0n ? -1 : 1;
  const signRight = right.coefficient === 0n ? 0 : right.coefficient < 0n ? -1 : 1;
  if (signLeft !== signRight) return signLeft < signRight ? -1 : 1;
  if (signLeft === 0) return 0;
  const leftDigits = (left.coefficient < 0n ? -left.coefficient : left.coefficient).toString().length;
  const rightDigits = (right.coefficient < 0n ? -right.coefficient : right.coefficient).toString().length;
  const leftMagnitude = leftDigits + left.exponent;
  const rightMagnitude = rightDigits + right.exponent;
  if (leftMagnitude !== rightMagnitude) {
    return (leftMagnitude < rightMagnitude ? -1 : 1) * signLeft;
  }
  const exponent = Math.min(left.exponent, right.exponent);
  const x = left.coefficient * 10n ** BigInt(left.exponent - exponent);
  const y = right.coefficient * 10n ** BigInt(right.exponent - exponent);
  return x === y ? 0 : x < y ? -1 : 1;
}

/** A key that is equal for numerically equal decimals ("1", "1.0" and "+1e0" share one key). */
export function decimalKey(value: Decimal): string {
  const {coefficient, exponent} = normalize(value);
  return `${coefficient}e${exponent}`;
}

/** True for zero (including "-0" and "0.00"). */
export function isZero(value: Decimal): boolean {
  return value.coefficient === 0n;
}

/** True for values below zero. */
export function isNegative(value: Decimal): boolean {
  return value.coefficient < 0n;
}
