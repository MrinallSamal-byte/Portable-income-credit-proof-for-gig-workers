const BUCKET = 'earnings-uploads';

// Files live at <worker_id>/<earning_id>.<ext> — the storage RLS policies
// key off that leading folder segment matching auth.uid(), so this path
// shape is load-bearing, not just organizational.
function pathFor(workerId, earningId, ext) {
  return `${workerId}/${earningId}${ext}`;
}

async function uploadEarningFile(supabase, { workerId, earningId, buffer, mimetype, ext }) {
  const path = pathFor(workerId, earningId, ext);
  const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, { contentType: mimetype });
  if (error) throw error;
  return path;
}

async function downloadEarningFile(supabase, storedPath) {
  const { data, error } = await supabase.storage.from(BUCKET).download(storedPath);
  if (error) throw error;
  return Buffer.from(await data.arrayBuffer());
}

module.exports = { uploadEarningFile, downloadEarningFile };
