// Public portal reads. Consumers share this entry point across web and native transports.
export * from "./reads/endpoints.js";
export { isFutureSemester } from "./reads/shared.js";
export * from "./reads/attendance.js";
export * from "./reads/subjectHistory.js";
export * from "./reads/results.js";
export * from "./reads/sgpa.js";
export * from "./reads/exams.js";
export * from "./reads/faculty.js";
export * from "./reads/student.js";
