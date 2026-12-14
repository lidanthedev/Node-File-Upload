# Node.js simple file upload

A tiny web page for uploading files and downloading them again. It runs on
plain Node.js with **no npm dependencies**.

### Requirements
- Node.js 22 or newer

### Run
```
git clone https://github.com/lidanthedev/Node-File-Upload.git
cd Node-File-Upload
npm start
```
The application will be served on `:3000`. There is nothing to `npm install`.

For development, `npm run dev` restarts the server when a file changes
(using Node's built-in `--watch`).

### Settings
| Variable     | Default     | What it does                     |
|--------------|-------------|----------------------------------|
| `PORT`       | `3000`      | Port to listen on                |
| `UPLOAD_DIR` | `./uploads` | Folder where uploaded files go   |

Up to 12 files can be uploaded at once. A file with the same name as an
existing one replaces it.

### Test
```
npm test
```
