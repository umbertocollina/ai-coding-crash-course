import { describe, it, expect, beforeEach, vi } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";

let testDb: ReturnType<typeof createTestDb>;
let base: ReturnType<typeof seedBaseData>;

vi.mock("~/db", () => ({
  get db() {
    return testDb;
  },
}));

import { getInstructorAnalytics } from "./analyticsService";
import { enrollUser } from "./enrollmentService";
import { createPurchase, createTeamPurchase } from "./purchaseService";
import { redeemCoupon } from "./couponService";
import { createModule } from "./moduleService";
import { createLesson } from "./lessonService";
import { markLessonComplete, markLessonInProgress } from "./progressService";
import { createQuiz, recordAttempt } from "./quizService";

function addStudent(email: string) {
  return testDb
    .insert(schema.users)
    .values({ name: email, email, role: schema.UserRole.Student })
    .returning()
    .get();
}

function addInstructor(email: string) {
  return testDb
    .insert(schema.users)
    .values({ name: email, email, role: schema.UserRole.Instructor })
    .returning()
    .get();
}

function addCourse(
  slug: string,
  instructorId: number,
  status: schema.CourseStatus = schema.CourseStatus.Published
) {
  return testDb
    .insert(schema.courses)
    .values({
      title: slug,
      slug,
      description: slug,
      salesCopy: slug,
      instructorId,
      categoryId: base.category.id,
      status,
    })
    .returning()
    .get();
}

function addLessons(courseId: number, howMany: number) {
  const module = createModule(courseId, "Module", null);
  return Array.from(
    { length: howMany },
    (_, i) => createLesson(module.id, `Lesson ${i + 1}`, null, null, null, null)
  );
}

function completionByCourse(analytics: {
  courses: { courseId: number; completionRate: number | null }[];
}) {
  return Object.fromEntries(
    analytics.courses.map((c) => [c.courseId, c.completionRate])
  );
}

function studentsByCourse(analytics: { courses: { courseId: number; students: number }[] }) {
  return Object.fromEntries(analytics.courses.map((c) => [c.courseId, c.students]));
}

function addQuiz(courseId: number, title = "Quiz") {
  const mod = createModule(courseId, `${title} module`, null);
  const lesson = createLesson(mod.id, `${title} lesson`, null, null, null, null);
  return createQuiz(lesson.id, title, 0.7);
}

describe("analyticsService", () => {
  beforeEach(() => {
    testDb = createTestDb();
    base = seedBaseData(testDb);
  });

  describe("getInstructorAnalytics", () => {
    it("reports the students and revenue of a course", () => {
      const other = addStudent("other@example.com");
      enrollUser(base.user.id, base.course.id, false, false);
      enrollUser(other.id, base.course.id, false, false);
      createPurchase(base.user.id, base.course.id, 4999, "US");
      createPurchase(other.id, base.course.id, 2500, "IN");

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses).toEqual([
        expect.objectContaining({
          courseId: base.course.id,
          title: "Test Course",
          students: 2,
          revenue: 7499,
        }),
      ]);
      expect(analytics.overall).toEqual(
        expect.objectContaining({ students: 2, revenue: 7499 })
      );
    });

    it("counts a student enrolled in two courses once overall", () => {
      const second = addCourse("second-course", base.instructor.id);
      const other = addStudent("other@example.com");
      enrollUser(base.user.id, base.course.id, false, false);
      enrollUser(base.user.id, second.id, false, false);
      enrollUser(other.id, second.id, false, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.overall.students).toBe(2);
      expect(studentsByCourse(analytics)).toEqual({
        [base.course.id]: 1,
        [second.id]: 2,
      });
    });

    it("sorts courses by revenue, highest first", () => {
      const cheap = addCourse("cheap-course", base.instructor.id);
      const pricey = addCourse("pricey-course", base.instructor.id);
      createPurchase(base.user.id, cheap.id, 1000, "US");
      createPurchase(base.user.id, pricey.id, 9000, "US");
      createPurchase(base.user.id, base.course.id, 5000, "US");

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses.map((c) => c.courseId)).toEqual([
        pricey.id,
        base.course.id,
        cheap.id,
      ]);
    });

    it("counts redeemed team seats as students and team purchases as revenue", () => {
      const buyer = addStudent("buyer@example.com");
      const redeemer = addStudent("redeemer@example.com");
      const { coupons } = createTeamPurchase(
        buyer.id,
        base.course.id,
        15000,
        "US",
        3
      );
      expect(redeemCoupon(coupons[0].code, redeemer.id, "US").ok).toBe(true);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0]).toEqual(
        expect.objectContaining({ students: 1, revenue: 15000 })
      );
      expect(analytics.overall).toEqual(
        expect.objectContaining({ students: 1, revenue: 15000 })
      );
    });

    it("includes discounted purchases at the amount actually paid", () => {
      const other = addStudent("other@example.com");
      createPurchase(base.user.id, base.course.id, 4999, "US");
      createPurchase(other.id, base.course.id, 1250, "IN");

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.overall.revenue).toBe(6249);
    });

    it("lists only the instructor's own courses, draft and archived included", () => {
      const draft = addCourse(
        "draft-course",
        base.instructor.id,
        schema.CourseStatus.Draft
      );
      const archived = addCourse(
        "archived-course",
        base.instructor.id,
        schema.CourseStatus.Archived
      );
      const rival = addInstructor("rival@example.com");
      const rivalCourse = addCourse("rival-course", rival.id);
      const other = addStudent("other@example.com");
      enrollUser(base.user.id, archived.id, false, false);
      createPurchase(base.user.id, archived.id, 3000, "US");
      enrollUser(other.id, rivalCourse.id, false, false);
      createPurchase(other.id, rivalCourse.id, 8000, "US");

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses.map((c) => c.courseId).sort()).toEqual(
        [base.course.id, draft.id, archived.id].sort()
      );
      expect(analytics.overall).toEqual(
        expect.objectContaining({ students: 1, revenue: 3000 })
      );
    });

    it("reports zero students and zero revenue for a course with no sales", () => {
      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0]).toEqual(
        expect.objectContaining({ students: 0, revenue: 0 })
      );
      expect(analytics.overall).toEqual(
        expect.objectContaining({ students: 0, revenue: 0 })
      );
    });

    it("counts a student as completed only when every lesson is completed", () => {
      const [first, second] = addLessons(base.course.id, 2);
      const partial = addStudent("partial@example.com");
      const idle = addStudent("idle@example.com");
      const finisher = addStudent("finisher@example.com");
      for (const student of [base.user, partial, idle, finisher]) {
        enrollUser(student.id, base.course.id, false, false);
      }
      markLessonComplete(finisher.id, first.id);
      markLessonComplete(finisher.id, second.id);
      markLessonComplete(partial.id, first.id);
      markLessonInProgress(partial.id, second.id);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0].completionRate).toBe(0.25);
    });

    it("reports no completion rate for a course without lessons or without enrollments", () => {
      const empty = addCourse("empty-course", base.instructor.id);
      addLessons(empty.id, 2);
      enrollUser(base.user.id, base.course.id, false, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(completionByCourse(analytics)).toEqual({
        [base.course.id]: null,
        [empty.id]: null,
      });
      expect(analytics.overall.completionRate).toBeNull();
    });

    it("pools the overall completion rate over all enrollments", () => {
      const [onlyLesson] = addLessons(base.course.id, 1);
      const big = addCourse("big-course", base.instructor.id);
      addLessons(big.id, 1);
      enrollUser(base.user.id, base.course.id, false, false);
      markLessonComplete(base.user.id, onlyLesson.id);
      for (const email of ["a@example.com", "b@example.com", "c@example.com"]) {
        enrollUser(addStudent(email).id, big.id, false, false);
      }

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(completionByCourse(analytics)).toEqual({
        [base.course.id]: 1,
        [big.id]: 0,
      });
      expect(analytics.overall.completionRate).toBe(0.25);
    });

    it("leaves enrollments in a course without lessons out of the overall completion rate", () => {
      const [onlyLesson] = addLessons(base.course.id, 1);
      const other = addStudent("other@example.com");
      enrollUser(base.user.id, base.course.id, false, false);
      enrollUser(other.id, base.course.id, false, false);
      markLessonComplete(base.user.id, onlyLesson.id);
      const lessonless = addCourse("lessonless-course", base.instructor.id);
      enrollUser(base.user.id, lessonless.id, false, false);
      enrollUser(other.id, lessonless.id, false, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(completionByCourse(analytics)).toEqual({
        [base.course.id]: 0.5,
        [lessonless.id]: null,
      });
      expect(analytics.overall.completionRate).toBe(0.5);
    });

    it("ignores other instructors' courses in the completion rate", () => {
      const [onlyLesson] = addLessons(base.course.id, 1);
      enrollUser(base.user.id, base.course.id, false, false);
      markLessonComplete(base.user.id, onlyLesson.id);
      const rival = addInstructor("rival@example.com");
      const rivalCourse = addCourse("rival-course", rival.id);
      addLessons(rivalCourse.id, 1);
      enrollUser(addStudent("other@example.com").id, rivalCourse.id, false, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.overall.completionRate).toBe(1);
    });

    it("judges completion from lesson progress, not the stored completion date", () => {
      const [first] = addLessons(base.course.id, 1);
      const finisher = addStudent("finisher@example.com");
      const enrollment = enrollUser(base.user.id, base.course.id, false, false);
      testDb
        .update(schema.enrollments)
        .set({ completedAt: new Date().toISOString() })
        .where(eq(schema.enrollments.id, enrollment.id))
        .run();
      enrollUser(finisher.id, base.course.id, false, false);
      markLessonComplete(finisher.id, first.id);
      addLessons(base.course.id, 1);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0].completionRate).toBe(0);
    });

    it("returns no courses and zero totals for an instructor without courses", () => {
      const analytics = getInstructorAnalytics(base.user.id);

      expect(analytics.courses).toEqual([]);
      expect(analytics.overall).toEqual(
        expect.objectContaining({ students: 0, revenue: 0 })
      );
    });
  });

  describe("quiz results", () => {
    it("counts only each student's best attempt at a quiz", () => {
      const other = addStudent("other@example.com");
      const quiz = addQuiz(base.course.id);
      enrollUser(base.user.id, base.course.id, false, false);
      enrollUser(other.id, base.course.id, false, false);
      recordAttempt(base.user.id, quiz.id, 0.4, false);
      recordAttempt(base.user.id, quiz.id, 0.9, true);
      recordAttempt(base.user.id, quiz.id, 0.6, false);
      recordAttempt(other.id, quiz.id, 0.5, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0].averageQuizScore).toBeCloseTo(0.7);
      expect(analytics.courses[0].quizPassRate).toBe(0.5);
    });

    it("leaves out students who never attempted a quiz", () => {
      const idle = addStudent("idle@example.com");
      const quiz = addQuiz(base.course.id);
      enrollUser(base.user.id, base.course.id, false, false);
      enrollUser(idle.id, base.course.id, false, false);
      recordAttempt(base.user.id, quiz.id, 0.8, true);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0].averageQuizScore).toBeCloseTo(0.8);
      expect(analytics.courses[0].quizPassRate).toBe(1);
    });

    it("counts one data point per quiz a student attempted", () => {
      const first = addQuiz(base.course.id, "First");
      const second = addQuiz(base.course.id, "Second");
      enrollUser(base.user.id, base.course.id, false, false);
      recordAttempt(base.user.id, first.id, 1, true);
      recordAttempt(base.user.id, second.id, 0.5, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0].averageQuizScore).toBeCloseTo(0.75);
      expect(analytics.courses[0].quizPassRate).toBe(0.5);
    });

    it("pools the overall figures over all data points, not across courses", () => {
      const second = addCourse("second-course", base.instructor.id);
      const firstQuiz = addQuiz(base.course.id);
      const secondQuiz = addQuiz(second.id);
      const a = addStudent("a@example.com");
      const b = addStudent("b@example.com");
      const c = addStudent("c@example.com");
      enrollUser(base.user.id, base.course.id, false, false);
      recordAttempt(base.user.id, firstQuiz.id, 1, true);
      for (const student of [a, b, c]) {
        enrollUser(student.id, second.id, false, false);
        recordAttempt(student.id, secondQuiz.id, 0.2, false);
      }

      const analytics = getInstructorAnalytics(base.instructor.id);

      // Averaging the two courses would give 0.6 and 0.5.
      expect(analytics.overall.averageQuizScore).toBeCloseTo(0.4);
      expect(analytics.overall.quizPassRate).toBe(0.25);
    });

    it("reports no quiz figures when nobody attempted a quiz", () => {
      const second = addCourse("second-course", base.instructor.id);
      addQuiz(base.course.id);
      const quiz = addQuiz(second.id);
      enrollUser(base.user.id, base.course.id, false, false);
      enrollUser(base.user.id, second.id, false, false);
      recordAttempt(base.user.id, quiz.id, 0, false);

      const analytics = getInstructorAnalytics(base.instructor.id);
      const course = analytics.courses.find((c) => c.courseId === base.course.id);

      expect(course).toEqual(
        expect.objectContaining({ averageQuizScore: null, quizPassRate: null })
      );
      expect(getInstructorAnalytics(base.user.id).overall).toEqual(
        expect.objectContaining({ averageQuizScore: null, quizPassRate: null })
      );
    });

    it("reports a zero score as zero, not as absent", () => {
      const quiz = addQuiz(base.course.id);
      enrollUser(base.user.id, base.course.id, false, false);
      recordAttempt(base.user.id, quiz.id, 0, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.overall).toEqual(
        expect.objectContaining({ averageQuizScore: 0, quizPassRate: 0 })
      );
    });

    it("ignores attempts by students not enrolled in the course", () => {
      const outsider = addStudent("outsider@example.com");
      const quiz = addQuiz(base.course.id);
      enrollUser(base.user.id, base.course.id, false, false);
      recordAttempt(base.user.id, quiz.id, 0.8, true);
      recordAttempt(outsider.id, quiz.id, 0.2, false);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.courses[0].averageQuizScore).toBeCloseTo(0.8);
      expect(analytics.courses[0].quizPassRate).toBe(1);
      expect(analytics.overall.averageQuizScore).toBeCloseTo(0.8);
      expect(analytics.overall.quizPassRate).toBe(1);
    });

    it("ignores attempts on other instructors' quizzes", () => {
      const rival = addInstructor("rival@example.com");
      const rivalCourse = addCourse("rival-course", rival.id);
      const rivalQuiz = addQuiz(rivalCourse.id);
      enrollUser(base.user.id, rivalCourse.id, false, false);
      recordAttempt(base.user.id, rivalQuiz.id, 0.9, true);

      const analytics = getInstructorAnalytics(base.instructor.id);

      expect(analytics.overall).toEqual(
        expect.objectContaining({ averageQuizScore: null, quizPassRate: null })
      );
    });
  });
});
