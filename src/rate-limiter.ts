/**
 * In-memory rate limiter for tracking user credits
 */

interface UserCredits {
  credits: number;
  lastReset: Date;
}

const DAILY_CREDIT_LIMIT = 1000;
const userCreditsMap = new Map<number, UserCredits>();

/**
 * Resets user credits if a day has passed
 */
function resetIfNeeded(userId: number): void {
  const userCredits = userCreditsMap.get(userId);
  if (!userCredits) return;

  const now = new Date();
  const lastReset = userCredits.lastReset;

  // Check if it's a new day
  const isNewDay =
    now.getDate() !== lastReset.getDate() ||
    now.getMonth() !== lastReset.getMonth() ||
    now.getFullYear() !== lastReset.getFullYear();

  if (isNewDay) {
    userCredits.credits = 0;
    userCredits.lastReset = now;
  }
}

/**
 * Checks if a user has enough credits for an operation
 */
export function hasCredits(userId: number, cost: number): boolean {
  resetIfNeeded(userId);

  const userCredits = userCreditsMap.get(userId);
  if (!userCredits) {
    // First time user, allow operation
    return true;
  }

  return userCredits.credits + cost <= DAILY_CREDIT_LIMIT;
}

/**
 * Consumes credits for a user
 */
export function consumeCredits(userId: number, cost: number): void {
  resetIfNeeded(userId);

  let userCredits = userCreditsMap.get(userId);
  if (!userCredits) {
    userCredits = {
      credits: 0,
      lastReset: new Date(),
    };
    userCreditsMap.set(userId, userCredits);
  }

  userCredits.credits += cost;
}

/**
 * Gets the remaining credits for a user
 */
export function getRemainingCredits(userId: number): number {
  resetIfNeeded(userId);

  const userCredits = userCreditsMap.get(userId);
  if (!userCredits) {
    return DAILY_CREDIT_LIMIT;
  }

  return Math.max(0, DAILY_CREDIT_LIMIT - userCredits.credits);
}

/**
 * Gets the used credits for a user
 */
export function getUsedCredits(userId: number): number {
  resetIfNeeded(userId);

  const userCredits = userCreditsMap.get(userId);
  if (!userCredits) {
    return 0;
  }

  return userCredits.credits;
}

/**
 * Wrapper function for AI operations with rate limiting
 * @param userId - Telegram user ID
 * @param cost - Credit cost of the operation
 * @param operation - The async function to execute
 * @returns Result with response, credits consumed, and remaining credits
 */
export async function withRateLimit<T>(
  userId: number,
  cost: number,
  operation: () => Promise<T>
): Promise<T | string> {
  // Check if user has enough credits
  if (!hasCredits(userId, cost)) {
    return `⚠️ Вы достигли дневного лимита кредитов (${DAILY_CREDIT_LIMIT}). Попробуйте завтра!`;
  }
  consumeCredits(userId, cost);

  // Execute the operation
  return await operation();
}
