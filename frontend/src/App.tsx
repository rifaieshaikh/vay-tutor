import { Navigate, Route, Routes, useParams } from "react-router-dom";
import { useSession } from "./app/SessionProvider";
import { AccessPage, UserAccessPage } from "./administration/access";
import { AuditPage } from "./administration/audit";
import { SettingsPage } from "./administration/settings";
import { AdmissionCreatePage, AdmissionPage, AdmissionsPage, EnquiriesPage, EnquiryImportPage, EnquiryPage } from "./admissions/pages";
import { AdmissionImportPage } from "./admissions/enquiryImport";
import { FormsPage } from "./admissions/questions";
import { BatchPage } from "./academics/batch";
import { BranchPage } from "./academics/branch";
import { BatchesPage, CoursePage, CoursesPage, InstitutePage } from "./academics/catalog";
import { BundleImportPage } from "./assessments/bundleImport";
import { ExamRegisterPage, ExamRegistersPage } from "./assessments/ecr";
import { MarksheetPage, MarksheetsPage } from "./assessments/marksheets";
import { OnlineAssessmentPage, OnlineAssessmentsPage, OnlineAttemptPage } from "./assessments/online";
import { ScholarshipImportWizardPage } from "./scholarships/importWizard";
import { ScholarshipExamPage, ScholarshipsPage } from "./scholarships/pages";
import { LoginPage } from "./pages/Login";
import { OverviewPage } from "./pages/Overview";
import { SetupPage } from "./pages/Setup";
import { Shell } from "./pages/Shell";
import { CardsPage } from "./reports/cards";
import { ViewsPage } from "./reports/views";
import { TeacherPage, TeachersPage } from "./staff/teachers";
import { StudentsPage } from "./students/directory";
import { StudentPage } from "./students/profile";
import { RouteUnavailable } from "./layouts/PageShells";
import { LoadingState, ErrorState } from "./ui";

function ExamImportRedirect() {
  const { examId = "" } = useParams();
  return <Navigate to={`/ecr/import?exam_id=${encodeURIComponent(examId)}`} replace />;
}

export function App() {
  const { health, session, ready, error, refresh, can } = useSession();

  if (!ready) {
    return <LoadingState>Loading Vay Tutor…</LoadingState>;
  }
  if (error) {
    return <ErrorState message={error} onRetry={() => void refresh()} />;
  }
  if (!health?.bootstrapped) {
    return <SetupPage onReady={refresh} />;
  }
  if (!session) {
    return <LoginPage onReady={refresh} />;
  }

  return (
    <Shell session={session} onChange={refresh}>
      <Routes>
        <Route path="/" element={<OverviewPage />} />
        <Route path="/import" element={<Navigate to="/ecr" replace />} />
        <Route path="/ecr" element={can("marksheet.view") ? <ExamRegistersPage canImport={can("marksheet.upload")} /> : <Navigate to="/" replace />} />
        <Route path="/ecr/import" element={can("marksheet.upload") ? <BundleImportPage /> : <Navigate to="/ecr" replace />} />
        <Route path="/ecr/exams/:examId/import" element={<ExamImportRedirect />} />
        <Route path="/ecr/:batchId" element={can("marksheet.view") ? <ExamRegisterPage canAdd={can("marksheet.upload")} /> : <Navigate to="/" replace />} />
        <Route path="/marksheets" element={can("marksheet.view") ? <MarksheetsPage canAdd={can("marksheet.upload")} /> : <Navigate to="/" replace />} />
        <Route path="/online-assessments" element={can("marksheet.view") ? <OnlineAssessmentsPage canAdd={can("marksheet.upload")} /> : <Navigate to="/" replace />} />
        <Route
          path="/online-assessments/:assessmentId"
          element={
            can("marksheet.view") ? (
              <OnlineAssessmentPage
                canEdit={can("marksheet.upload") || can("catalog.correct") || can("catalog.manage")}
                canPublish={can("marksheet.publish")}
                canSit={can("marksheet.upload") || can("marksheet.edit_draft")}
              />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/online-attempts/:attemptId"
          element={
            can("marksheet.view") ? (
              <OnlineAttemptPage canGrade={can("marksheet.upload") || can("marksheet.edit_draft")} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/marksheets/:marksheetId"
          element={
            can("marksheet.view") ? (
              <MarksheetPage
                canSetBands={can("marksheet.edit_draft") || can("marksheet.correct")}
                canEditDraft={can("marksheet.edit_draft")}
                canSubmit={can("marksheet.submit")}
                canCorrect={can("marksheet.correct")}
                canPublish={can("marksheet.publish")}
                canWithdraw={can("marksheet.withdraw")}
              />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/scholarship"
          element={can("scholarship.view") ? <ScholarshipsPage canAdd={can("scholarship.upload")} /> : <Navigate to="/" replace />}
        />
        <Route
          path="/scholarship/:examId"
          element={
            can("scholarship.view") ? (
              <ScholarshipExamPage canUpload={can("scholarship.upload")} canSend={can("scholarship.send")} />
            ) : (
              <Navigate to="/" replace />
            )
          }
        />
        <Route
          path="/scholarship/:examId/import"
          element={can("scholarship.upload") ? <ScholarshipImportWizardPage /> : <Navigate to="/scholarship" replace />}
        />
        <Route
          path="/scholarship/:examId/imports/:importId"
          element={can("scholarship.upload") ? <ScholarshipImportWizardPage /> : <Navigate to="/scholarship" replace />}
        />
        <Route path="/cards" element={can("progress_card.view") ? <CardsPage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/views" element={can("dashboard.view") ? <ViewsPage /> : <Navigate to="/" replace />} />
        <Route path="/students" element={can("student.lookup") ? <StudentsPage session={session} /> : <Navigate to="/" replace />} />
        <Route
          path="/students/enquiries"
          element={can("student.lookup") ? <EnquiriesPage session={session} /> : (
            <RouteUnavailable eyebrow="Admissions" title="Enquiries unavailable" message="Your account cannot open enquiries. Ask an administrator if you need access." returnTo="/" returnLabel="Back to dashboard" />
          )}
        />
        <Route
          path="/students/enquiries/import"
          element={can("student.manage") ? <EnquiryImportPage session={session} /> : (
            <RouteUnavailable eyebrow="Admissions" title="Import unavailable" message="Your account cannot import enquiries." returnTo="/students/enquiries" returnLabel="Back to enquiries" />
          )}
        />
        <Route
          path="/students/enquiries/:enquiryId"
          element={can("student.lookup") ? <EnquiryPage /> : (
            <RouteUnavailable eyebrow="Admissions" title="Enquiry unavailable" message="Your account cannot open this enquiry." returnTo="/students/enquiries" returnLabel="Back to enquiries" />
          )}
        />
        <Route
          path="/students/admissions"
          element={can("student.lookup") ? <AdmissionsPage session={session} /> : (
            <RouteUnavailable eyebrow="Admissions" title="Admissions unavailable" message="Your account cannot open applications. Ask an administrator if you need access." returnTo="/" returnLabel="Back to dashboard" />
          )}
        />
        <Route
          path="/students/admissions/import"
          element={can("student.manage") ? <AdmissionImportPage session={session} /> : (
            <RouteUnavailable eyebrow="Admissions" title="Import unavailable" message="Your account cannot import applications." returnTo="/students/admissions" returnLabel="Back to admissions" />
          )}
        />
        <Route
          path="/students/admissions/new"
          element={can("student.manage") ? <AdmissionCreatePage /> : (
            <RouteUnavailable eyebrow="Admissions" title="New application unavailable" message="Your account cannot create applications." returnTo="/students/admissions" returnLabel="Back to admissions" />
          )}
        />
        <Route
          path="/students/admissions/:admissionId"
          element={can("student.lookup") ? <AdmissionPage /> : (
            <RouteUnavailable eyebrow="Admissions" title="Application unavailable" message="Your account cannot open this application." returnTo="/students/admissions" returnLabel="Back to admissions" />
          )}
        />
        <Route path="/teachers" element={can("user.manage") ? <TeachersPage /> : <Navigate to="/" replace />} />
        <Route path="/teachers/:teacherId" element={can("user.manage") ? <TeacherPage /> : <Navigate to="/" replace />} />
        <Route path="/students/:studentId" element={can("student.lookup") ? <StudentPage /> : <Navigate to="/" replace />} />
        <Route path="/institute" element={can("student.lookup") ? <InstitutePage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/institute/branches/:branchId" element={can("student.lookup") ? <BranchPage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/courses" element={can("student.lookup") ? <CoursesPage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/courses/:courseId" element={can("student.lookup") ? <CoursePage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/batches" element={can("student.lookup") ? <BatchesPage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/batches/:batchId" element={can("student.lookup") ? <BatchPage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/access" element={can("user.manage") ? <AccessPage /> : <Navigate to="/" replace />} />
        <Route path="/access/:userId" element={can("user.manage") ? <UserAccessPage /> : <Navigate to="/" replace />} />
        <Route path="/audit" element={can("audit.view") ? <AuditPage /> : <Navigate to="/" replace />} />
        <Route path="/settings" element={can("dashboard.view") ? <SettingsPage session={session} /> : <Navigate to="/" replace />} />
        <Route path="/forms" element={can("catalog.correct") || can("catalog.manage") ? <FormsPage /> : <Navigate to="/" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Shell>
  );
}
