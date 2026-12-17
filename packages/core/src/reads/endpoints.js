export const marksReportEndpoints = Object.freeze({
  standard: "/studentsexamview/printstudent-exammarks",
});

export const isMarksReportPath = (path) => /^\/studentsexamview\/printstudent-exammarks\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/.test(path);

// Shared by feature readers and transport-aware refresh policy.
export const featurePostEndpoints = Object.freeze({
  attendance: Object.freeze({
    registrations: "/StudentClassAttendance/getstudentInforegistrationforattendence",
    overview: "/StudentClassAttendance/getstudentattendancedetail",
    current: "/StudentClassAttendance/getstudentsubjectpersentage",
    previous: "/StudentClassAttendance/getpreviousstudentsubjectpersentage",
  }),
  marks: Object.freeze({
    semesters: "/studentcommonsontroller/getsemestercode-exammarks",
    rows: "/studentsexamview/getstudent-exammarks",
  }),
  exams: Object.freeze({
    semesters: "/studentcommonsontroller/getsemestercode-withstudentexamevents",
    events: "/studentcommonsontroller/getstudentexamevents",
    schedule: "/studentsttattview/getstudent-examschedule",
  }),
  more: Object.freeze({
    credits: "/feedbackformcontroller/getCreadits",
    feedback: "/feedbackformcontroller/getDataForFeedback",
    registrationTerms: "/registrationslip/getStudentInfo",
    confirmation: "/registrationslip/getStudentRegistrationInfo",
    addDropTerms: "/adddropsubjectstatus/getsemestercodelist",
    addDrop: "/adddropsubjectstatus/getsubjectstatus",
    moocTerms: "/moocsubjectstatus/getsemestercodelist",
    mooc: "/moocsubjectstatus/getsubjectstatus",
    facultyRegistrations: "/reqsubfaculty/getregistrationList",
    faculties: "/reqsubfaculty/getfaculties",
    gradeInfo: "/studentgradecard/getstudentinfo",
    gradeRegistrations: "/studentgradecard/getregistrationList",
    grades: "/studentgradecard/showstudentgradecard",
    sgpaInfo: "/studentsgpacgpa/loadData",
    sgpaCurrent: "/studentsgpacgpa/checkIfstudentmasterexist",
    sgpaSemesters: "/studentsgpacgpa/getallsemesterdata",
    sgpaDetail: "/studentsgpacgpa/getallsemesterdatadetail",
  }),
});
