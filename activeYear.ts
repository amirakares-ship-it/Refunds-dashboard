/**
 * The year the dashboard is currently showing (latest year in the uploaded sheet,
 * or the one picked in the Year filter). Set once by App, read by titles / charts.
 */
let activeYear = new Date().getFullYear();
export const setActiveYear = (y: number) => { activeYear = y; };
export const getActiveYear = () => activeYear;
