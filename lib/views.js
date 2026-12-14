const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ESCAPES[ch]);
}

export function formatSize(bytes) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = bytes;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(2)} ${units[unit]}`;
}

/**
 * @param {{ user: string, files: { name: string, size: number }[] }} data
 */
export function renderIndex({ user, files }) {
  const rows = files
    .map(
      (file) => `
          <tr>
            <td><a href="/${encodeURIComponent(file.name)}" download>${escapeHtml(file.name)}</a></td>
            <td>${formatSize(file.size)}</td>
          </tr>`,
    )
    .join('');

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Node.js Simple File Upload</title>
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css">
  <style>
    #uploadForm { padding-top: 20px; display: flex; justify-content: space-between; gap: 1rem; }
    #uploadForm input { flex: 0.8; }
    #uploadForm button { flex: 0.15; }
  </style>
</head>
<body>
  <div class="container">
    <h1>Node.js Simple File Upload by ${escapeHtml(user)}</h1>
    <form id="uploadForm" action="/upload" method="post" enctype="multipart/form-data">
      <input type="file" name="files" class="form-control" id="file" multiple>
      <button class="btn btn-primary" type="submit">Upload</button>
    </form>
    <table class="table">
      <thead>
        <tr>
          <th>File Name</th>
          <th>Size</th>
        </tr>
      </thead>
      <tbody>${rows}
      </tbody>
    </table>
  </div>
</body>
</html>
`;
}
