// Bound the JSON envelope separately from the decoded UTF-8 content.
export const pageBytes=8*1024*1024;
// JSON.stringify expands one content byte into at most six bytes (\u00XX for a
// control character). The envelope must cover that worst case, otherwise a
// page the schemas accept is rejected by the transport before it is read.
export const pageRequestBytes=6*pageBytes+64*1024;
export const isPage=path=>/\.html?$/i.test(path);
