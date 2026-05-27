# OneDrive Hi-Res Player

Web app nghe FLAC/hi-res từ link OneDrive chia sẻ công khai. App gồm:

- Frontend HTML/CSS/JS thuần.
- Backend Node.js native HTTP, không cần dependency npm.
- Resolver lấy direct-download URL từ link OneDrive công khai.
- Endpoint `/api/stream` proxy audio và chuyển tiếp header `Range` để tua bài.
- Playlist lưu trong `localStorage` của trình duyệt.
- Dockerfile và `fly.toml` để deploy lên Fly.io.

## Vì sao chọn Fly.io thay vì Vercel?

Nghe FLAC hi-res cần kết nối streaming dài và có thể tiêu tốn nhiều băng thông. Vercel Functions có giới hạn thời lượng và không phải lựa chọn tốt để proxy file audio lớn. Fly.io chạy Node app như một service/container dài hạn, phù hợp hơn cho proxy streaming.

## Chạy local

```bash
npm run dev
```

Mở:

```text
http://localhost:8080
```

## Deploy Fly.io

Cài `flyctl`, đăng nhập, rồi chạy:

```bash
fly launch --no-deploy
fly deploy
```

Nếu đổi tên app trong `fly.toml`, tên phải là duy nhất trên Fly.io.

## Cách dùng

1. Upload file nhạc lên OneDrive.
2. Chọn chia sẻ công khai: “Anyone with the link can view”.
3. Dán link vào form trên web.
4. Bấm phát.

## Ghi chú về FLAC/hi-res

- Browser phải hỗ trợ FLAC. Chrome/Edge/Firefox desktop thường ổn hơn Safari/iOS.
- HTML5 Audio không bảo đảm bit-perfect output; chất lượng cuối cùng còn phụ thuộc OS mixer, DAC, sample-rate conversion và thiết bị phát.
- Không nên dùng app này để công khai nhạc có bản quyền nếu bạn không có quyền phân phối.

## File ví dụ bạn gửi

`Nam Cuong - Bay Giữa Ngân Hà (1).flac` được nhận diện là FLAC stereo 24-bit / 48 kHz, thời lượng khoảng 236.8 giây, dung lượng khoảng 45.9 MB.
