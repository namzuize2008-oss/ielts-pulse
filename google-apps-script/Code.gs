/**
 * IELTS Pulse · Google Drive Folder Reader (Google Apps Script Web App)
 *
 * HƯỚNG DẪN DEPLOY (chỉ làm 1 lần):
 * 1. Mở https://script.google.com -> Dự án mới (New project).
 * 2. Dán toàn bộ file Code.gs này vào.
 * 3. Thay FOLDER_ID bằng ID thư mục Google Drive chứa các file .json / .txt / .md của bạn.
 *    (ID là đoạn mã sau `/folders/` trên thanh địa chỉ Drive).
 * 4. (Tùy chọn bảo mật) Đặt SECRET_TOKEN nếu muốn khóa link riêng.
 * 5. Bấm Deploy -> New deployment -> Web app:
 *    - Execute as: Me
 *    - Who has access: Anyone (hoặc Anyone with the link)
 * 6. Copy URL kết thúc bằng `/exec` dán vào IELTS Pulse -> Cài đặt -> Liên kết thư mục Google Drive.
 */

const FOLDER_ID = 'DAN_ID_THU_MUC_GOOGLE_DRIVE_VAO_DAY';
const SECRET_TOKEN = ''; // Tùy chọn: để trống nếu không dùng mã khóa

function doGet(e) {
  try {
    const params = (e && e.parameter) || {};
    if (SECRET_TOKEN && params.token !== SECRET_TOKEN) {
      return jsonOut({ ok: false, error: 'Sai mã token truy cập.' });
    }
    if (!FOLDER_ID || FOLDER_ID === 'DAN_ID_THU_MUC_GOOGLE_DRIVE_VAO_DAY') {
      return jsonOut({ ok: false, error: 'Chưa cấu hình FOLDER_ID trong Code.gs.' });
    }

    const action = (params.action || 'list').toLowerCase();

    if (action === 'list') {
      const folder = DriveApp.getFolderById(FOLDER_ID);
      const files = folder.getFiles();
      const items = [];
      while (files.hasNext()) {
        const f = files.next();
        const name = f.getName();
        if (!/\.(json|txt|md)$/i.test(name)) continue;
        items.push({
          id: f.getId(),
          name: name,
          mimeType: f.getMimeType(),
          size: f.getSize(),
          updatedAt: f.getLastUpdated().toISOString(),
        });
      }
      // Sort newest first
      items.sort(function (a, b) {
        return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
      });
      return jsonOut({ ok: true, folderName: folder.getName(), files: items });
    }

    if (action === 'read') {
      const id = params.id;
      if (!id) return jsonOut({ ok: false, error: 'Thiếu tham số id file.' });
      const f = getAllowedFile(id);
      return jsonOut({
        ok: true,
        file: {
          id: f.getId(),
          name: f.getName(),
          content: f.getBlob().getDataAsString('UTF-8'),
        },
      });
    }

    if (action === 'readmany') {
      const idsRaw = (params.ids || '').trim();
      if (!idsRaw) return jsonOut({ ok: false, error: 'Thiếu danh sách ids.' });
      const ids = idsRaw.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      const files = ids.map(function (id) {
        const f = getAllowedFile(id);
        return {
          id: f.getId(),
          name: f.getName(),
          content: f.getBlob().getDataAsString('UTF-8'),
        };
      });
      return jsonOut({ ok: true, files: files });
    }

    return jsonOut({ ok: false, error: 'Action không hợp lệ: ' + action });
  } catch (err) {
    return jsonOut({ ok: false, error: String(err && err.message ? err.message : err) });
  }
}

// Chỉ cho đọc file .json / .txt / .md nằm trực tiếp trong FOLDER_ID.
// Không có bước này, ai có link /exec và biết ID sẽ đọc được mọi file trong Drive của bạn.
function getAllowedFile(id) {
  const f = DriveApp.getFileById(id);
  const parents = f.getParents();
  while (parents.hasNext()) {
    if (parents.next().getId() === FOLDER_ID && /\.(json|txt|md)$/i.test(f.getName())) return f;
  }
  throw new Error('File không nằm trong thư mục IELTS Pulse.');
}

function jsonOut(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
