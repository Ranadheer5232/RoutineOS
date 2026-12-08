// Sanitize a cell value to prevent CSV formula injection (Excel / Google Sheets)
export const sanitizeCsvCell = (value) => {
  const str = String(value ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  return `"${neutralized.replace(/"/g, '""')}"`;
};

// Export routines and history records to CSV
export const exportRoutinesToCSV = (routines = []) => {
  const rows = [
    ["Routine Title", "Category", "Frequency", "Task Title", "Total Completed Days", "Created At"],
  ];

  routines.forEach((routine) => {
    const category = routine.category || "lifestyle";
    const freq = routine.frequency || "daily";
    const createdAt = routine.createdAt ? new Date(routine.createdAt).toLocaleDateString() : "";

    if (routine.tasks && routine.tasks.length > 0) {
      routine.tasks.forEach((task) => {
        const completedDaysCount = (task.completedDates || []).length;
        rows.push([
          sanitizeCsvCell(routine.title),
          sanitizeCsvCell(category),
          sanitizeCsvCell(freq),
          sanitizeCsvCell(task.title),
          completedDaysCount,
          sanitizeCsvCell(createdAt),
        ]);
      });
    } else {
      rows.push([
        sanitizeCsvCell(routine.title),
        sanitizeCsvCell(category),
        sanitizeCsvCell(freq),
        sanitizeCsvCell("N/A"),
        0,
        sanitizeCsvCell(createdAt),
      ]);
    }
  });

  const csvContent = "data:text/csv;charset=utf-8," + rows.map((e) => e.join(",")).join("\n");
  const encodedUri = encodeURI(csvContent);
  const link = document.createElement("a");
  link.setAttribute("href", encodedUri);
  link.setAttribute("download", `routineos_export_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};

// Export full backup to JSON
export const exportRoutinesToJSON = (routines = [], analytics = {}, achievements = []) => {
  const exportObject = {
    appName: "RoutineOS",
    exportDate: new Date().toISOString(),
    version: "2.0",
    analyticsSummary: analytics,
    routinesCount: routines.length,
    routines,
    achievements,
  };

  const dataStr = "data:text/json;charset=utf-8," + encodeURIComponent(JSON.stringify(exportObject, null, 2));
  const link = document.createElement("a");
  link.setAttribute("href", dataStr);
  link.setAttribute("download", `routineos_backup_${new Date().toISOString().slice(0, 10)}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};
