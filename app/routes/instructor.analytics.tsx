import { Link, data, isRouteErrorResponse } from "react-router";
import type { Route } from "./+types/instructor.analytics";
import { getInstructorAnalytics } from "~/services/analyticsService";
import { getCurrentUserId } from "~/lib/session";
import { getUserById } from "~/services/userService";
import { Card, CardContent, CardHeader } from "~/components/ui/card";
import { Button } from "~/components/ui/button";
import { AlertTriangle, BarChart3, CheckCircle2, ClipboardCheck, DollarSign, Users } from "lucide-react";
import { UserRole } from "~/db/schema";

export function meta() {
  return [
    { title: "Analytics — Cadence" },
    { name: "description", content: "Students, revenue and quiz results across your courses" },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);

  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to view your analytics.", {
      status: 401,
    });
  }

  const user = getUserById(currentUserId);

  if (!user || user.role !== UserRole.Instructor) {
    throw data("Only instructors can access this page.", {
      status: 403,
    });
  }

  return getInstructorAnalytics(currentUserId);
}

// A missing rate (nothing to measure) is shown as a dash, not 0%.
function formatRate(rate: number | null): string {
  return rate === null ? "—" : `${Math.round(rate * 100)}%`;
}

// Unlike formatPrice, zero revenue is shown as "$0.00", not "Free".
function formatRevenue(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

// A dash means there is nothing to measure, not a zero result.
function formatPercent(fraction: number | null): string {
  return fraction === null ? "—" : `${Math.round(fraction * 100)}%`;
}

export default function InstructorAnalytics({
  loaderData,
}: Route.ComponentProps) {
  const { overall, courses } = loaderData;

  return (
    <div className="mx-auto max-w-7xl p-6 lg:p-8">
      <nav className="mb-6 text-sm text-muted-foreground">
        <Link to="/" className="hover:text-foreground">
          Home
        </Link>
        <span className="mx-2">/</span>
        <span className="text-foreground">Analytics</span>
      </nav>

      <div className="mb-8">
        <h1 className="text-3xl font-bold">Analytics</h1>
        <p className="mt-1 text-muted-foreground">
          How your courses are doing as a whole
        </p>
      </div>

      {courses.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <BarChart3 className="mb-4 size-12 text-muted-foreground/50" />
          <h2 className="text-lg font-medium">No courses yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Analytics will appear once you have created a course.
          </p>
        </div>
      ) : (
        <>
          <div className="mb-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            <Card>
              <CardHeader className="flex flex-row items-center gap-2 text-sm text-muted-foreground">
                <Users className="size-4" />
                Students
              </CardHeader>
              <CardContent className="text-3xl font-bold">
                {overall.students}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center gap-2 text-sm text-muted-foreground">
                <DollarSign className="size-4" />
                Revenue
              </CardHeader>
              <CardContent className="text-3xl font-bold">
                {formatRevenue(overall.revenue)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center gap-2 text-sm text-muted-foreground">
                <CheckCircle2 className="size-4" />
                Completion rate
              </CardHeader>
              <CardContent className="text-3xl font-bold">
                {formatRate(overall.completionRate)}
              </CardContent>
            </Card>
            <Card>
              <CardHeader className="flex flex-row items-center gap-2 text-sm text-muted-foreground">
                <ClipboardCheck className="size-4" />
                Quiz results
              </CardHeader>
              <CardContent>
                <span className="text-3xl font-bold">
                  {formatPercent(overall.averageQuizScore)}
                </span>
                <span className="ml-2 text-sm text-muted-foreground">
                  avg score · {formatPercent(overall.quizPassRate)} passed
                </span>
              </CardContent>
            </Card>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-muted-foreground">
                <tr>
                  <th className="px-4 py-3 font-medium">Course</th>
                  <th className="px-4 py-3 text-right font-medium">Students</th>
                  <th className="px-4 py-3 text-right font-medium">Revenue</th>
                  <th className="px-4 py-3 text-right font-medium">Completion</th>
                  <th className="px-4 py-3 text-right font-medium">Avg quiz score</th>
                  <th className="px-4 py-3 text-right font-medium">Quiz pass rate</th>
                </tr>
              </thead>
              <tbody>
                {courses.map((course) => (
                  <tr key={course.courseId} className="border-t">
                    <td className="px-4 py-3">
                      <Link
                        to={`/instructor/${course.courseId}/students`}
                        className="font-medium hover:text-primary"
                      >
                        {course.title}
                      </Link>
                      <span className="ml-2 text-xs capitalize text-muted-foreground">
                        {course.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">{course.students}</td>
                    <td className="px-4 py-3 text-right">
                      {formatRevenue(course.revenue)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatRate(course.completionRate)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatPercent(course.averageQuizScore)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {formatPercent(course.quizPassRate)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred while loading your analytics.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message = typeof error.data === "string" ? error.data : "Please select a user from the DevUI panel.";
    } else if (error.status === 403) {
      title = "Access denied";
      message = typeof error.data === "string" ? error.data : "You don't have permission to access this page.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <div className="flex items-center justify-center gap-3">
          <Link to="/courses">
            <Button variant="outline">Browse Courses</Button>
          </Link>
          <Link to="/">
            <Button>Go Home</Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
