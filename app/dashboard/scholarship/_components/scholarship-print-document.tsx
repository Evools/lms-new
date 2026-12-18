"use client";

import React from "react";
import { formatMonthKeyToLabel } from "../_lib/scholarship-calculator";
import { ScholarshipGroupInfo, StudentScholarshipRow } from "./types";

interface ScholarshipPrintDocumentProps {
  currentGroup?: ScholarshipGroupInfo;
  selectedMonth: string;
  subjects: string[];
  calculatedRows: StudentScholarshipRow[];
  excellentStudents: StudentScholarshipRow[];
  goodStudents: StudentScholarshipRow[];
  printAcademicYearInfo: {
    monthName: string;
    academicYear: string;
  };
}

export function ScholarshipPrintDocument({
  currentGroup,
  selectedMonth,
  subjects,
  calculatedRows,
  excellentStudents,
  goodStudents,
  printAcademicYearInfo,
}: ScholarshipPrintDocumentProps) {
  const scholarshipEligibleRows = calculatedRows.filter(
    (st) => st.status === "EXCELLENT" || st.status === "GOOD"
  );

  return (
    <div className="scholarship-printable-doc">
      <div style={{ textAlign: "center", marginBottom: "18px" }}>
        <div style={{ fontWeight: "bold", fontSize: "14pt", lineHeight: 1.3 }}>
          Список учащихся группы «{currentGroup?.name}» по профессии
        </div>
        <div style={{ fontWeight: "bold", fontSize: "14pt", lineHeight: 1.3 }}>
          «{currentGroup?.specialtyName || "Разработчик Веб и мультимедийных приложений"} за{" "}
          {formatMonthKeyToLabel(selectedMonth).toLowerCase()}»
        </div>
      </div>

      <table
        style={{
          width: "100%",
          borderCollapse: "collapse",
          border: "1.5px solid #000000",
          fontSize: "11pt",
          fontFamily: "Times New Roman, serif",
        }}
      >
        <thead>
          <tr>
            <th
              style={{
                border: "1px solid #000000",
                padding: "6px 4px",
                textAlign: "center",
                width: "12%",
                fontWeight: "bold",
              }}
            >
              № п\п
            </th>
            <th
              style={{
                border: "1px solid #000000",
                padding: "6px 8px",
                textAlign: "center",
                width: "60%",
                fontWeight: "bold",
              }}
            >
              Ф.И.О. учащихся
            </th>
            <th
              style={{
                border: "1px solid #000000",
                padding: "6px 8px",
                textAlign: "center",
                width: "28%",
                fontWeight: "bold",
              }}
            >
              Поименный номер
            </th>
          </tr>
        </thead>
        <tbody>
          {/* Category 1: на «5» */}
          <tr>
            <td
              colSpan={3}
              style={{
                border: "1px solid #000000",
                padding: "5px 8px",
                textAlign: "center",
                fontWeight: "bold",
              }}
            >
              на «5»
            </td>
          </tr>
          {excellentStudents.length === 0 ? (
            <tr>
              <td
                colSpan={3}
                style={{
                  border: "1px solid #000000",
                  padding: "5px 8px",
                  textAlign: "center",
                }}
              >
                —
              </td>
            </tr>
          ) : (
            excellentStudents.map((st, idx) => (
              <tr key={st.studentId}>
                <td
                  style={{
                    border: "1px solid #000000",
                    padding: "5px 6px",
                    textAlign: "left",
                  }}
                >
                  {idx + 1}.
                </td>
                <td
                  style={{
                    border: "1px solid #000000",
                    padding: "5px 8px",
                    textAlign: "left",
                  }}
                >
                  {st.studentName}
                </td>
                <td
                  style={{
                    border: "1px solid #000000",
                    padding: "5px 8px",
                    textAlign: "center",
                  }}
                >
                  {st.rollNumber || "—"}
                </td>
              </tr>
            ))
          )}

          {/* Category 2: на «5» и «4» */}
          <tr>
            <td
              colSpan={3}
              style={{
                border: "1px solid #000000",
                padding: "5px 8px",
                textAlign: "center",
                fontWeight: "bold",
              }}
            >
              на «5» и «4»
            </td>
          </tr>
          {goodStudents.length === 0 ? (
            <tr>
              <td
                colSpan={3}
                style={{
                  border: "1px solid #000000",
                  padding: "5px 8px",
                  textAlign: "center",
                }}
              >
                —
              </td>
            </tr>
          ) : (
            goodStudents.map((st, idx) => (
              <tr key={st.studentId}>
                <td
                  style={{
                    border: "1px solid #000000",
                    padding: "5px 6px",
                    textAlign: "left",
                  }}
                >
                  {excellentStudents.length + idx + 1}.
                </td>
                <td
                  style={{
                    border: "1px solid #000000",
                    padding: "5px 8px",
                    textAlign: "left",
                  }}
                >
                  {st.studentName}
                </td>
                <td
                  style={{
                    border: "1px solid #000000",
                    padding: "5px 8px",
                    textAlign: "center",
                  }}
                >
                  {st.rollNumber || "—"}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>

      {/* Page 1 Footer Signature */}
      <div
        style={{
          marginTop: "60px",
          display: "flex",
          justifyContent: "space-between",
          fontSize: "12pt",
          fontWeight: "bold",
        }}
      >
        <div>Мастер п/о _____________________</div>
        <div style={{ marginRight: "30px" }}>
          {currentGroup?.curatorName || "Вопольский В.В"}
        </div>
      </div>

      {/* PAGE 2: ТАБЕЛЬ УЧЕТА УСПЕВАЕМОСТИ УЧАЩИХСЯ (ПО ДИСЦИПЛИНАМ) */}
      <div className="scholarship-page-break">
        <div style={{ textAlign: "center", marginBottom: "18px" }}>
          <div style={{ fontWeight: "bold", fontSize: "13pt", lineHeight: 1.3 }}>
            Табель учета успеваемость учащихся группы {currentGroup?.name} по профессии «{currentGroup?.specialtyName || "Разработчик Веб и мультимедийных приложений"}» за {printAcademicYearInfo.monthName} месяц {printAcademicYearInfo.academicYear} учебного года
          </div>
        </div>

        <table
          style={{
            width: "100%",
            borderCollapse: "collapse",
            border: "1.5px solid #000000",
            fontSize: "10pt",
            fontFamily: "Times New Roman, serif",
          }}
        >
          <thead>
            <tr>
              <th
                style={{
                  border: "1px solid #000000",
                  padding: "4px",
                  textAlign: "center",
                  width: "36px",
                  fontWeight: "bold",
                  verticalAlign: "middle",
                }}
              >
                №<br />п/п
              </th>
              <th
                style={{
                  border: "1px solid #000000",
                  padding: "4px 8px",
                  textAlign: "center",
                  fontWeight: "bold",
                  verticalAlign: "middle",
                }}
              >
                Ф.И.О. учащихся
              </th>
              {subjects.map((subj) => (
                <th
                  key={subj}
                  style={{
                    border: "1px solid #000000",
                    textAlign: "center",
                    verticalAlign: "bottom",
                    padding: "6px 2px",
                    width: "34px",
                    height: "115px",
                  }}
                >
                  <div
                    style={{
                      writingMode: "vertical-rl",
                      transform: "rotate(180deg)",
                      whiteSpace: "nowrap",
                      fontSize: "9pt",
                      fontWeight: "bold",
                      margin: "0 auto",
                    }}
                  >
                    {subj}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {scholarshipEligibleRows.length === 0 ? (
              <tr>
                <td
                  colSpan={2 + subjects.length}
                  style={{
                    border: "1px solid #000000",
                    padding: "8px",
                    textAlign: "center",
                    fontStyle: "italic",
                  }}
                >
                  Учащихся, назначенных на стипендию, нет
                </td>
              </tr>
            ) : (
              scholarshipEligibleRows.map((st, idx) => (
                <tr key={st.studentId}>
                  <td
                    style={{
                      border: "1px solid #000000",
                      padding: "4px",
                      textAlign: "center",
                    }}
                  >
                    {idx + 1}.
                  </td>
                  <td
                    style={{
                      border: "1px solid #000000",
                      padding: "4px 8px",
                      textAlign: "left",
                      whiteSpace: "nowrap",
                    }}
                  >
                    {st.studentName}
                  </td>
                  {subjects.map((subj) => (
                    <td
                      key={subj}
                      style={{
                        border: "1px solid #000000",
                        padding: "4px 2px",
                        textAlign: "center",
                        fontFamily: "monospace, sans-serif",
                        fontWeight: "bold",
                        fontSize: "9.5pt",
                      }}
                    >
                      {st.grades[subj] || ""}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>

        {/* Page 2 Signatures & Commission Block */}
        <div
          style={{
            marginTop: "45px",
            fontSize: "10.5pt",
            lineHeight: 1.45,
          }}
        >
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <tbody>
              <tr>
                <td style={{ width: "35%", verticalAlign: "top", fontWeight: "bold" }}>
                  Мастер п/о группы {currentGroup?.name}
                </td>
                <td style={{ width: "65%", verticalAlign: "top", fontWeight: "bold" }}>
                  {currentGroup?.curatorName || "Вопольский В.В"}
                </td>
              </tr>
              <tr>
                <td style={{ verticalAlign: "top", fontWeight: "bold", paddingTop: "6px" }}>
                  Председатель
                </td>
                <td style={{ verticalAlign: "top", paddingTop: "6px" }}>
                  Зам. директора по УВР Бейшенова К.Ж
                </td>
              </tr>
              <tr>
                <td style={{ verticalAlign: "top", fontWeight: "bold", paddingTop: "6px" }}>
                  Члены комиссии
                </td>
                <td style={{ verticalAlign: "top", paddingTop: "6px" }}>
                  Старший мастер Сатыбалдиева К.Б.<br />
                  Преподаватель кыргыз.языка: Жумакенова А.К.<br />
                  Преподаватель русского.языка: Тиленбаева Н.Ы.<br />
                  Мастер п/о Цыс Р.Ф<br />
                  Мастер п/о Бейшенова Б.Ж
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
