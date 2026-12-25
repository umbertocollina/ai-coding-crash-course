import { and, eq, count, countDistinct, sum } from "drizzle-orm";
import { db } from "~/db";
import {
  courses,
  enrollments,
  lessons,
  modules,
  purchases,
  quizAttempts,
  quizzes,
} from "~/db/schema";

// ─── Analytics Service ───
// Read-only figures for an instructor's analytics page: overall totals and
// one entry per course the instructor owns (any status).
// Revenue is in cents, the gross sum of amounts paid.

export interface CourseAnalytics extends QuizResults {
  courseId: number;
  title: string;
  slug: string;
  status: string;
  students: number;
  revenue: number;
}

export interface OverallAnalytics extends QuizResults {
  students: number;
  revenue: number;
}

export interface InstructorAnalytics {
  overall: OverallAnalytics;
  courses: CourseAnalytics[];
}

export function getInstructorAnalytics(
  instructorId: number
): InstructorAnalytics {
  const ownedCourses = db
    .select()
    .from(courses)
    .where(eq(courses.instructorId, instructorId))
    .all();

  const quizPoints = getQuizDataPoints(instructorId);

  const courseAnalytics: CourseAnalytics[] = ownedCourses.map((course) => {
    const students =
      db
        .select({ value: count() })
        .from(enrollments)
        .where(eq(enrollments.courseId, course.id))
        .get()?.value ?? 0;
    const revenue = Number(
      db
        .select({ value: sum(purchases.amountPaid) })
        .from(purchases)
        .where(eq(purchases.courseId, course.id))
        .get()?.value ?? 0
    );
    return {
      ...quizResults(quizPoints.filter((p) => p.courseId === course.id)),
      courseId: course.id,
      title: course.title,
      slug: course.slug,
      status: course.status,
      students,
      revenue,
    };
  });

  return {
    overall: {
      ...quizResults(quizPoints),
      students:
        db
          .select({ value: countDistinct(enrollments.userId) })
          .from(enrollments)
          .innerJoin(courses, eq(enrollments.courseId, courses.id))
          .where(eq(courses.instructorId, instructorId))
          .get()?.value ?? 0,
      revenue: courseAnalytics.reduce((total, c) => total + c.revenue, 0),
    },
    courses: courseAnalytics.sort((a, b) => b.revenue - a.revenue),
  };
}

// Quiz results: `null` when there is no attempt to measure.
// Scores are fractions between 0 and 1, as stored on the attempt.
export interface QuizResults {
  averageQuizScore: number | null;
  quizPassRate: number | null;
}

interface QuizDataPoint {
  courseId: number;
  score: number;
  passed: boolean;
}

// One data point per (enrolled student, attempted quiz) of the instructor's
// courses, taken from the student's best-scoring attempt.
function getQuizDataPoints(instructorId: number): QuizDataPoint[] {
  const attempts = db
    .select({
      courseId: courses.id,
      userId: quizAttempts.userId,
      quizId: quizAttempts.quizId,
      score: quizAttempts.score,
      passed: quizAttempts.passed,
    })
    .from(quizAttempts)
    .innerJoin(quizzes, eq(quizAttempts.quizId, quizzes.id))
    .innerJoin(lessons, eq(quizzes.lessonId, lessons.id))
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .innerJoin(
      enrollments,
      and(
        eq(enrollments.courseId, courses.id),
        eq(enrollments.userId, quizAttempts.userId)
      )
    )
    .where(eq(courses.instructorId, instructorId))
    .all();

  const best = new Map<string, QuizDataPoint>();
  for (const attempt of attempts) {
    const key = `${attempt.userId}:${attempt.quizId}`;
    const current = best.get(key);
    if (!current || attempt.score > current.score) {
      best.set(key, {
        courseId: attempt.courseId,
        score: attempt.score,
        passed: attempt.passed,
      });
    }
  }
  return [...best.values()];
}

function quizResults(points: QuizDataPoint[]): QuizResults {
  if (points.length === 0) {
    return { averageQuizScore: null, quizPassRate: null };
  }
  const totalScore = points.reduce((total, p) => total + p.score, 0);
  const passedCount = points.filter((p) => p.passed).length;
  return {
    averageQuizScore: totalScore / points.length,
    quizPassRate: passedCount / points.length,
  };
}
