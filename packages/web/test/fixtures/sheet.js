import { createElement } from "react";
import { load } from "./ssr.js";

const { SubjectDetailSheet: Sheet } = await load("/src/components/SubjectDetailSheet.tsx");
const { SubjectHistory } = await load("/src/components/SubjectHistory.tsx");

// Supply the lazy child directly so tests can render the sheet synchronously.
export const SubjectDetailSheet = props => createElement(SubjectHistory, { ...props, Sheet });
