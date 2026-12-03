import { FormEvent, useMemo } from "react";
import { Option } from "../filters";
import { Choice, StudentDialog as Dialog } from "../ui";
import { recordedName, StudentEnrollment } from "./links";
import { enrollmentLine } from "./profileHelpers";
import { StudentDetail, StudentOptions, TransferPreview } from "./profileTypes";

export function EnrollmentDatesDialog({
  target,
  startedOn,
  setStartedOn,
  endedOn,
  setEndedOn,
  error,
  saving,
  onClose,
  onSubmit,
}: {
  target: StudentEnrollment;
  startedOn: string;
  setStartedOn: (value: string) => void;
  endedOn: string;
  setEndedOn: (value: string) => void;
  error: string;
  saving: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
}) {
  return (
    <Dialog title="Enrollment dates" onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p className="meta">{recordedName(target.branch_name)} · {recordedName(target.course_name)} · {recordedName(target.batch_name)}</p>
        <div className="form-grid">
          <label>From
            <input type="date" value={startedOn} onChange={(event) => setStartedOn(event.target.value)} />
          </label>
          <label>Until
            <input type="date" value={endedOn} onChange={(event) => setEndedOn(event.target.value)} />
          </label>
        </div>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={() => onClose()}>Cancel</button>
          <button type="submit" disabled={saving}>{saving ? "Saving…" : "Save"}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function TransferDialog({
  transferFrom,
  options,
  addBranch,
  addCourses,
  addBatches,
  addCourse,
  addBatch,
  addStarted,
  setAddStarted,
  transferReason,
  setTransferReason,
  transferPreview,
  setTransferPreview,
  addError,
  addSaving,
  chooseAdd,
  onClose,
  onPreview,
  onConfirm,
}: {
  transferFrom: StudentEnrollment;
  options: StudentOptions;
  addBranch: string;
  addCourses: Option[];
  addBatches: Option[];
  addCourse: string;
  addBatch: string;
  addStarted: string;
  setAddStarted: (value: string) => void;
  transferReason: string;
  setTransferReason: (value: string) => void;
  transferPreview: TransferPreview | null;
  setTransferPreview: (value: TransferPreview | null) => void;
  addError: string;
  addSaving: boolean;
  chooseAdd: (field: "branch_id" | "course_id" | "batch_id", value: string) => void;
  onClose: () => void;
  onPreview: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
  onConfirm: () => void | Promise<void>;
}) {
  const branchOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...options.branches.map((item) => ({ value: item.id, label: item.label }))],
    [options.branches],
  );
  const courseOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...addCourses.map((item) => ({ value: item.id, label: item.label }))],
    [addCourses],
  );
  const batchOptions = useMemo(
    () => [
      { value: "", label: "Choose" },
      ...addBatches.filter((item) => item.id !== transferFrom.batch_id).map((item) => ({ value: item.id, label: item.label })),
    ],
    [addBatches, transferFrom.batch_id],
  );

  return (
    <Dialog title="Transfer enrollment" onClose={onClose}>
      <form className="form-grid" onSubmit={onPreview}>
        <p className="span-2">From {enrollmentLine(transferFrom)}. The current batch stays on record.</p>
        <label>Branch
          <Choice aria-label="Branch" value={addBranch} options={branchOptions} onChange={(value) => chooseAdd("branch_id", value)} />
        </label>
        <label>Course
          <Choice aria-label="Course" value={addCourse} options={courseOptions} onChange={(value) => chooseAdd("course_id", value)} />
        </label>
        <label className="span-2">Batch
          <Choice aria-label="Batch" value={addBatch} options={batchOptions} onChange={(value) => chooseAdd("batch_id", value)} />
        </label>
        <label>Effective date
          <input type="date" value={addStarted} onChange={(event) => { setAddStarted(event.target.value); setTransferPreview(null); }} />
        </label>
        <label className="span-2">Reason
          <input value={transferReason} aria-label="Transfer reason" onChange={(event) => { setTransferReason(event.target.value); setTransferPreview(null); }} />
        </label>
        {transferPreview ? (
          <div className="span-2">
            <p>{transferPreview.source_batch || "Current batch"} ends on {transferPreview.source_ends_on}. {transferPreview.target_batch || "New batch"} starts on {transferPreview.target_starts_on}.</p>
            <p>{transferPreview.overlap}</p>
            <p>{transferPreview.results}</p>
          </div>
        ) : null}
        {addError ? <p className="error span-2" role="alert">{addError}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={() => onClose()}>Cancel</button>
          <button type="submit" disabled={addSaving}>{addSaving ? "Working…" : "Preview transfer"}</button>
          <button type="button" disabled={addSaving || !transferPreview} onClick={() => void onConfirm()}>{addSaving ? "Saving…" : "Confirm transfer"}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function ArchiveDialog({
  shown,
  archiveReason,
  setArchiveReason,
  archiveError,
  archiveSaving,
  onClose,
  onSubmit,
}: {
  shown: StudentDetail;
  archiveReason: string;
  setArchiveReason: (value: string) => void;
  archiveError: string;
  archiveSaving: boolean;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
}) {
  return (
    <Dialog title={shown.archived ? "Reactivate student" : "Archive student"} onClose={onClose}>
      <form onSubmit={onSubmit}>
        <p>{shown.archived
          ? "This student returns to the default directory. Current enrollments and published results stay as they are."
          : "This hides the student from the default directory. It does not end enrollments or remove published results."}</p>
        <label>Reason
          <input value={archiveReason} aria-label="Archive reason" onChange={(event) => setArchiveReason(event.target.value)} />
        </label>
        {archiveError ? <p className="error" role="alert">{archiveError}</p> : null}
        <div className="dialog-actions">
          <button type="button" className="quiet" onClick={() => onClose()}>Cancel</button>
          <button type="submit" disabled={archiveSaving}>{archiveSaving ? "Saving…" : shown.archived ? "Reactivate" : "Archive"}</button>
        </div>
      </form>
    </Dialog>
  );
}

export function AddEnrollmentDialog({
  options,
  addBranch,
  addCourses,
  addBatches,
  addCourse,
  addBatch,
  addStarted,
  setAddStarted,
  addError,
  addSaving,
  chooseAdd,
  onClose,
  onSubmit,
}: {
  options: StudentOptions;
  addBranch: string;
  addCourses: Option[];
  addBatches: Option[];
  addCourse: string;
  addBatch: string;
  addStarted: string;
  setAddStarted: (value: string) => void;
  addError: string;
  addSaving: boolean;
  chooseAdd: (field: "branch_id" | "course_id" | "batch_id", value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void | Promise<void>;
}) {
  const branchOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...options.branches.map((item) => ({ value: item.id, label: item.label }))],
    [options.branches],
  );
  const courseOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...addCourses.map((item) => ({ value: item.id, label: item.label }))],
    [addCourses],
  );
  const batchOptions = useMemo(
    () => [{ value: "", label: "Choose" }, ...addBatches.map((item) => ({ value: item.id, label: item.label }))],
    [addBatches],
  );

  return (
    <Dialog title="Add enrollment" onClose={onClose}>
      <form className="form-grid" onSubmit={onSubmit}>
        <label>Branch
          <Choice aria-label="Branch" value={addBranch} options={branchOptions} onChange={(value) => chooseAdd("branch_id", value)} />
        </label>
        <label>Course
          <Choice aria-label="Course" value={addCourse} options={courseOptions} onChange={(value) => chooseAdd("course_id", value)} />
        </label>
        <label className="span-2">Batch
          <Choice aria-label="Batch" value={addBatch} options={batchOptions} onChange={(value) => chooseAdd("batch_id", value)} />
        </label>
        <label>From
          <input type="date" value={addStarted} onChange={(event) => setAddStarted(event.target.value)} />
        </label>
        {addError ? <p className="error span-2" role="alert">{addError}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={() => onClose()}>Cancel</button>
          <button type="submit" disabled={addSaving}>{addSaving ? "Saving…" : "Add enrollment"}</button>
        </div>
      </form>
    </Dialog>
  );
}
