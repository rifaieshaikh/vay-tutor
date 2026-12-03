import { ChangeEvent, FormEvent, RefObject } from "react";
import { AcademicRecord, BLOOD_GROUPS, EMPTY_RECORD, GENDERS } from "../records";
import { QuestionControl } from "../admissions/questions";
import {
  BusinessAnswer,
  Conflict,
  CourseProfile,
  FormQuestion,
  PROFILE_FIELDS,
  ProfileValues,
  StudentDetail,
} from "./profileTypes";
import { Portrait, businessRows } from "./profileHelpers";

export const EDIT_SECTION_TITLE: Record<"personal" | "education" | "admissions", string> = {
  personal: "Edit personal details",
  education: "Edit previous education",
  admissions: "Edit admission answers",
};

export type StudentProfileEditProps = {
  section: "personal" | "education" | "admissions";
  hideHeading?: boolean;
  student: StudentDetail;
  draft: ProfileValues;
  records: AcademicRecord[];
  profiles: CourseProfile[];
  businessAnswers: BusinessAnswer[];
  businessQuestions: FormQuestion[];
  conflict: Conflict | null;
  error: string;
  saveState: "idle" | "saving" | "saved" | "error";
  photoError: string;
  aliasName: string;
  editedFields: ReadonlyArray<keyof ProfileValues>;
  nameRef: RefObject<HTMLInputElement | null>;
  photoRef: RefObject<HTMLInputElement | null>;
  onChange: (key: keyof ProfileValues) => (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => void;
  onCancel: () => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onUseSavedDetails: () => void;
  onUploadPhoto: (file: File) => void;
  onRemovePhoto: () => void;
  onAliasNameChange: (value: string) => void;
  onAddAlias: (event: FormEvent<HTMLFormElement>) => void;
  onRemoveAlias: (aliasId: string) => void;
  setRecords: React.Dispatch<React.SetStateAction<AcademicRecord[]>>;
  setProfiles: React.Dispatch<React.SetStateAction<CourseProfile[]>>;
  setBusinessAnswers: React.Dispatch<React.SetStateAction<BusinessAnswer[]>>;
  markDirty: () => void;
};

export function StudentProfileEdit(props: StudentProfileEditProps) {
  const {
    section,
    hideHeading = false,
    student,
    draft,
    records,
    profiles,
    businessAnswers,
    businessQuestions,
    conflict,
    error,
    saveState,
    photoError,
    aliasName,
    editedFields,
    nameRef,
    photoRef,
    onChange,
    onCancel,
    onSave,
    onUseSavedDetails,
    onUploadPhoto,
    onRemovePhoto,
    onAliasNameChange,
    onAddAlias,
    onRemoveAlias,
    setRecords,
    setProfiles,
    setBusinessAnswers,
    markDirty,
  } = props;

  return (
    <section className="student-edit form-bounded" aria-label={hideHeading ? EDIT_SECTION_TITLE[section] : undefined} aria-labelledby={hideHeading ? undefined : "student-edit-heading"}>
      {hideHeading ? null : <h2 id="student-edit-heading">{EDIT_SECTION_TITLE[section]}</h2>}
      {section === "personal" ? (
        <form className="photo-field" onSubmit={(event) => event.preventDefault()}>
          <div className="photo-row">
            <Portrait name={student.display_name} studentId={student.id} photoId={student.photo_id} />
            <div className="photo-actions">
              <input
                ref={photoRef}
                className="sr-only"
                type="file"
                accept="image/jpeg,image/png,image/webp"
                aria-label="Student photo"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) onUploadPhoto(file);
                }}
              />
              <button type="button" onClick={() => photoRef.current?.click()}>Replace photo</button>
              {student.photo_id ? <button type="button" className="quiet" onClick={onRemovePhoto}>Remove photo</button> : null}
            </div>
          </div>
          {photoError ? <p className="error" role="alert">{photoError}</p> : null}
        </form>
      ) : null}
      <form className="form-grid" onSubmit={onSave}>
        {section === "personal" ? (
          <>
            <label className="span-2">Name
              <input ref={nameRef} value={draft.display_name} aria-label="Student name" onChange={onChange("display_name")} />
            </label>
            <label>Date of birth
              <input type="date" value={draft.date_of_birth} aria-label="Date of birth" onChange={onChange("date_of_birth")} />
            </label>
            <label>Gender
              <select value={draft.gender} aria-label="Gender" onChange={onChange("gender")}>
                <option value="">Not recorded</option>
                {GENDERS.map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>
            <label>Blood group
              <select value={draft.blood_group} aria-label="Blood group" onChange={onChange("blood_group")}>
                <option value="">Not recorded</option>
                {BLOOD_GROUPS.map((group) => <option key={group} value={group}>{group}</option>)}
              </select>
            </label>
            <label>Contact number
              <input value={draft.phone} aria-label="Contact number" onChange={onChange("phone")} />
            </label>
            <label>Email
              <input value={draft.email} aria-label="Email" onChange={onChange("email")} />
            </label>
            <label>Parent or guardian phone
              <input value={draft.guardian_phone} aria-label="Parent or guardian phone" onChange={onChange("guardian_phone")} />
            </label>
            <label className="span-2">Parent or guardian
              <input value={draft.guardian_name} aria-label="Parent or guardian" onChange={onChange("guardian_name")} />
            </label>
            <label className="span-2">Notes
              <textarea value={draft.notes} rows={3} aria-label="Notes" onChange={onChange("notes")} />
            </label>
            <p className="span-2 section-label">Address</p>
            <label className="span-2">Address line 1
              <textarea value={draft.street} rows={2} aria-label="Address line 1" onChange={onChange("street")} />
            </label>
            <label className="span-2">Address line 2
              <input value={draft.address_line_2} aria-label="Address line 2" onChange={onChange("address_line_2")} />
            </label>
            <label>City
              <input value={draft.place} aria-label="City" onChange={onChange("place")} />
            </label>
            <label>District
              <input value={draft.district} aria-label="District" onChange={onChange("district")} />
            </label>
            <label>State
              <input value={draft.state} aria-label="State" onChange={onChange("state")} />
            </label>
            <label>PIN
              <input value={draft.pin} inputMode="numeric" maxLength={6} aria-label="PIN" onChange={onChange("pin")} />
            </label>
          </>
        ) : section === "education" ? (
          <>
            {records.map((item, index) => (
              <div className="span-2 form-grid" key={index}>
                <label>Qualification
                  <input value={item.qualification} aria-label={`Qualification ${index + 1}`} onChange={(event) => {
                    const value = event.target.value;
                    setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, qualification: value } : recordItem));
                    markDirty();
                  }} />
                </label>
                <label>Stream or department
                  <input value={item.stream} aria-label={`Stream ${index + 1}`} onChange={(event) => {
                    const value = event.target.value;
                    setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, stream: value } : recordItem));
                    markDirty();
                  }} />
                </label>
                <label className="span-2">Institution
                  <input value={item.institution} aria-label={`Institution ${index + 1}`} onChange={(event) => {
                    const value = event.target.value;
                    setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, institution: value } : recordItem));
                    markDirty();
                  }} />
                </label>
                <label>Mark
                  <input value={item.mark} aria-label={`Mark ${index + 1}`} onChange={(event) => {
                    const value = event.target.value;
                    setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, mark: value } : recordItem));
                    markDirty();
                  }} />
                </label>
                <label>Year of passing
                  <input value={item.year_of_passing} inputMode="numeric" maxLength={4} aria-label={`Year of passing ${index + 1}`} onChange={(event) => {
                    const value = event.target.value;
                    setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, year_of_passing: value } : recordItem));
                    markDirty();
                  }} />
                </label>
                <label>Board or university
                  <input value={item.board} aria-label={`Board ${index + 1}`} onChange={(event) => {
                    const value = event.target.value;
                    setRecords((current) => current.map((recordItem, recordIndex) => recordIndex === index ? { ...recordItem, board: value } : recordItem));
                    markDirty();
                  }} />
                </label>
              </div>
            ))}
            <div className="span-2">
              <button type="button" className="quiet" onClick={() => { setRecords((current) => [...current, { ...EMPTY_RECORD }]); markDirty(); }}>Add academic record</button>
            </div>
          </>
        ) : (
          <>
            {businessRows(businessAnswers, businessQuestions).map((answer) => {
              const question = businessQuestions.find((item) => item.id === answer.question_id);
              return (
                <label key={answer.question_id} className={question?.answer_type === "boolean" ? "checkbox-row span-2" : "span-2"}>
                  {question?.answer_type === "boolean" ? (
                    <QuestionControl type="boolean" choices={[]} value={answer.value} label={answer.label || "Question"} onChange={(value) => {
                      setBusinessAnswers((current) => {
                        const next = current.filter((item) => item.question_id !== answer.question_id);
                        return [...next, { question_id: answer.question_id, label: answer.label, value }];
                      });
                      markDirty();
                    }} />
                  ) : null}
                  <span>{answer.label || "Question"}</span>
                  {question?.answer_type === "boolean" ? null : (
                    <QuestionControl type={question?.answer_type || "text"} choices={question?.choices || []} value={answer.value} label={answer.label || "Question"} onChange={(value) => {
                      setBusinessAnswers((current) => {
                        const next = current.filter((item) => item.question_id !== answer.question_id);
                        return [...next, { question_id: answer.question_id, label: answer.label, value }];
                      });
                      markDirty();
                    }} />
                  )}
                </label>
              );
            })}
            {profiles.map((profile) => (
              <div className="span-2" key={profile.course_id}>
                <p className="section-label">{profile.course_name || "Course"} details</p>
                {profile.answers.map((answer) => (
                  <label key={answer.question_id} className={answer.answer_type === "boolean" ? "checkbox-row" : undefined}>
                    {answer.answer_type === "boolean" ? (
                      <QuestionControl type="boolean" choices={[]} value={answer.value} label={answer.label || "Course answer"} onChange={(value) => {
                        setProfiles((current) => current.map((item) => item.course_id === profile.course_id ? {
                          ...item,
                          answers: item.answers.map((entry) => entry.question_id === answer.question_id ? { ...entry, value } : entry),
                        } : item));
                        markDirty();
                      }} />
                    ) : null}
                    <span>{answer.label || "Answer"}</span>
                    {answer.answer_type === "boolean" ? null : (
                      <QuestionControl type={answer.answer_type || "text"} choices={answer.choices || []} value={answer.value} label={answer.label || "Course answer"} onChange={(value) => {
                        setProfiles((current) => current.map((item) => item.course_id === profile.course_id ? {
                          ...item,
                          answers: item.answers.map((entry) => entry.question_id === answer.question_id ? { ...entry, value } : entry),
                        } : item));
                        markDirty();
                      }} />
                    )}
                  </label>
                ))}
              </div>
            ))}
          </>
        )}
        {conflict ? (
          <div className="compare span-2">
            {(["display_name", ...editedFields] as Array<keyof ProfileValues>).filter((key) => (conflict.proposed[key] || "") !== (conflict.current[key] || "")).map((key) => (
              <p key={key}>
                {key === "display_name" ? "Name" : PROFILE_FIELDS.find(([field]) => field === key)?.[1]}:
                yours <strong>{conflict.proposed[key] || "Not recorded"}</strong>,
                saved <strong>{conflict.current[key] || "Not recorded"}</strong>
              </p>
            ))}
            <div className="row-actions">
              <button type="submit" disabled={saveState === "saving"}>Save my details</button>
              <button type="button" className="quiet" onClick={onUseSavedDetails}>Use the saved details</button>
            </div>
          </div>
        ) : null}
        {error ? <p className="error span-2" role="alert">{error}</p> : null}
        <div className="dialog-actions span-2">
          <button type="button" className="quiet" onClick={onCancel}>Cancel</button>
          <button type="submit" disabled={saveState === "saving" || !draft.display_name.trim()}>{saveState === "saving" ? "Saving…" : "Save"}</button>
        </div>
      </form>
      {section === "personal" ? (
        <form className="dialog-section" onSubmit={onAddAlias}>
          <h3>Previous names</h3>
          {student.aliases.length === 0 ? <p className="meta">None recorded.</p> : (
            <ul className="alias-list">
              {student.aliases.map((item) => (
                <li key={item.id}>
                  <span>{item.display_name}</span>
                  <button type="button" className="quiet" onClick={() => onRemoveAlias(item.id)} aria-label={`Remove ${item.display_name}`}>Remove</button>
                </li>
              ))}
            </ul>
          )}
          <label>Add a previous name
            <input value={aliasName} onChange={(event) => onAliasNameChange(event.target.value)} aria-label="Previous name" />
          </label>
          <div className="dialog-actions">
            <button type="submit" disabled={!aliasName.trim()}>Add name</button>
          </div>
        </form>
      ) : null}
    </section>
  );
}