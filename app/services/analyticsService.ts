import { eq, count, countDistinct, sum } from "drizzle-orm";
import { db } from "~/db";
import { courses, enrollments, purchases } from "~/db/schema";

// ─── Analytics Service ───
// Read-only figures for an instructor's analytics page: overall totals and
// one entry per course the instructor owns (any status).
// Revenue is in cents, the gross sum of amounts paid.

export interface CourseAnalytics {
  courseId: number;
  title: string;
  slug: string;
  status: string;
  students: number;
  revenue: number;
}

export interface OverallAnalytics {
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
