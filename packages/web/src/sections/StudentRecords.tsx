import { useState } from "react";
import { features, officialPortal } from "@juet/core";
import { SelectPill } from "../components/AppBar";
import { SectionError, formatSemester } from "../components/DataViews";
import { useFeature } from "../hooks/useFeature";
import { client } from "../lib/portal";
import type { Semester, Session } from "../types";

const { studentLinks } = officialPortal;
const registrationText = {
  ready: "Registration confirmed. Your slip is available.",
  confirmed: "Registration confirmed. The slip isn’t available yet.",
  pending: "Registration not yet confirmed.",
  unavailable: "JUET hasn’t enabled registration.",
};

type Kind = "registration" | "addDrop" | "mooc";
type Choice = { subjectcode?: string; subjectdesc?: string; approvalstatus?: string };

// Load just the selected record. Status is short-lived and stays out of offline storage.
export function StudentRecords({ session }: { session: Session }) {
  const [kind, setKind] = useState("");
  return (
    <details className="student-records" onToggle={event => { if (!event.currentTarget.open) setKind(""); }}>
      <summary>Registration &amp; documents</summary>
      <div className="student-records-body">
        <SelectPill aria-label="Check status" value={kind} onChange={event => setKind(event.target.value)}>
          <option value="">Check status…</option>
          <option value="registration">Registration</option>
          <option value="addDrop">Add/drop</option>
          <option value="mooc">MOOC choices</option>
          <option value="feedback">Feedback</option>
        </SelectPill>
        {kind === "feedback" ? <Feedback session={session} />
          : kind && <TermRecords key={kind} session={session} kind={kind as Kind} />}
        <small>Download from JUET in your browser. You may need to sign in.</small>
        <div className="student-documents">
          <a href={studentLinks.slip} target="_blank" rel="noopener noreferrer">Registration slip</a>
          <a href={studentLinks.receipts} target="_blank" rel="noopener noreferrer">Fee receipts</a>
        </div>
      </div>
    </details>
  );
}

function Feedback({ session }: { session: Session }) {
  const result = useFeature<boolean>({ run: signal => features.hasPendingFeedback(client, session, { signal }) });
  if (result.error) return <SectionError label="Feedback" error={result.error} retry={result.retry} />;
  if (result.data == null) return <span role="status">Checking feedback…</span>;
  return result.data
    ? <a href={studentLinks.feedback} target="_blank" rel="noopener noreferrer">Complete pending feedback on JUET</a>
    : <span>No feedback pending.</span>;
}

function TermRecords({ session, kind }: { session: Session; kind: Kind }) {
  const terms = useFeature<Semester[]>({ run: signal => features.getStatusSemesters(client, session, kind, { signal }) });
  const [selected, setSelected] = useState("");
  if (terms.error) return <SectionError label="Semesters" error={terms.error} retry={terms.retry} />;
  if (!terms.data) return <span role="status">Checking semesters…</span>;
  if (!terms.data.length) return <span>No registrations listed.</span>;
  const id = selected || String(terms.data[0].registrationid);
  return (
    <>
      <SelectPill aria-label="Registration semester" value={id} onChange={event => setSelected(event.target.value)}>
        {terms.data.map(term => <option key={term.registrationid} value={term.registrationid}>
          {formatSemester(term.registrationcode ?? term.registrationdesc ?? term.registrationid)}
        </option>)}
      </SelectPill>
      <TermStatus key={id} session={session} kind={kind} id={id} />
    </>
  );
}

function TermStatus({ session, kind, id }: { session: Session; kind: Kind; id: string }) {
  const result = useFeature<keyof typeof registrationText | { choices: Choice[]; rejected: Choice[] }>({
    run: signal => kind === "registration"
      ? features.getRegistrationStatus(client, session, id, { signal })
      : features.getChoiceStatus(client, session, kind, id, { signal }),
  });
  if (result.error) return <SectionError label="Status" error={result.error} retry={result.retry} />;
  const data = result.data;
  if (!data) return <span role="status">Checking status…</span>;
  if (typeof data === "string") return <span>{registrationText[data]}</span>;
  if (!data.choices.length && !data.rejected.length) return <span>No choices listed.</span>;
  return (
    <ul>
      {data.rejected.map((row, i) => <li key={i}>Rejected · {row.subjectdesc || row.subjectcode}</li>)}
      {data.choices.map((row, i) => <li key={i}>
        {row.subjectdesc || row.subjectcode}{row.approvalstatus && ` · ${row.approvalstatus}`}
      </li>)}
    </ul>
  );
}
