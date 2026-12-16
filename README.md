# 3D Factory Layout & Simulation Studio (Web Edition)

Ứng dụng thiết kế mặt bằng nhà máy 3D (CAD / glTF 2.0 / Three.js) và mô phỏng dòng chảy sản xuất - logistics đa tầng chạy trực tiếp trên trình duyệt (100% Static WebGL, không cần máy chủ backend).

## Triển khai trực tiếp lên GitHub Pages

1. Tạo một Repository mới trên GitHub (ví dụ: `factory-layout-studio`).
2. Đẩy hoặc tải toàn bộ các tệp và thư mục bên trong gói bản web này (`index.html`, `cad.html`, `.nojekyll`, `css/`, `js/`, `assets/`, `parts/`, `.github/`) lên nhánh `main` ở cấp thư mục gốc của Repository.
3. Mở **Settings → Pages** trên GitHub Repository:
   - **Cách 1 (Khuyên dùng - GitHub Actions):** Tại mục **Source**, chọn **GitHub Actions** -> workflow `Deploy Web Factory Studio to GitHub Pages` sẽ tự động phát hành trang web.
   - **Cách 2 (Deploy from a branch):** Chọn **Deploy from a branch** -> nhánh `main` -> thư mục `/ (root)` -> nhấn **Save** (tệp `.nojekyll` đã được cấu hình sẵn để phục vụ trực tiếp toàn bộ mô hình `.glb` và `.json`).
4. Truy cập đường dẫn `https://<ten-tai-khoan>.github.io/<ten-repo>/` sau khoảng 30–60 giây.
