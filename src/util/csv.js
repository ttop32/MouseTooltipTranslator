export function toCsv(rows) {
  return rows
    .map((row) =>
      row
        .map((value) => {
          var text = String(value ?? "");
          return /[",\r\n]|^\s|\s$/.test(text)
            ? `"${text.replace(/"/g, '""')}"`
            : text;
        })
        .join(",")
    )
    .join("\r\n");
}

export function parseCsv(text) {
  var rows = [];
  var row = [];
  var field = "";
  var isQuoted = false;
  text = String(text).replace(/^\uFEFF/, "");

  var endRow = () => {
    row.push(field);
    if (row.some((value) => value.trim())) {
      rows.push(row);
    }
    row = [];
    field = "";
  };

  for (var i = 0; i < text.length; i++) {
    var char = text[i];
    if (isQuoted) {
      if (char != '"') {
        field += char;
      } else if (text[i + 1] == '"') {
        field += '"';
        i++;
      } else {
        isQuoted = false;
      }
    } else if (char == '"' && field == "") {
      isQuoted = true;
    } else if (char == ",") {
      row.push(field);
      field = "";
    } else if (char == "\n" || char == "\r") {
      endRow();
    } else {
      field += char;
    }
  }
  endRow();
  return rows;
}

// tab separated file with the header lines anki reads when importing.
// Anki finds duplicates by the first column, so it is the original text.
export function toAnkiText(rows) {
  var quote = (value) => `"${String(value ?? "").replace(/"/g, '""')}"`;
  var toTag = (value) => String(value ?? "").trim().replace(/\s+/g, "_");
  return [
    "#separator:tab",
    "#html:false",
    "#columns:Source\tTranslation\tDictionary\tTags",
    "#tags column:4",
    ...rows.map(({ sourceText, targetText, dict, group }) =>
      [sourceText, targetText, dict, toTag(group)].map(quote).join("\t")
    ),
  ].join("\n");
}

export function downloadCsv(content, filename) {
  downloadText("\uFEFF" + content, filename, "text/csv");
}

export function downloadText(content, filename, type = "text/plain") {
  var url = URL.createObjectURL(
    new Blob([content], { type: `${type};charset=utf-8` })
  );
  var link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
