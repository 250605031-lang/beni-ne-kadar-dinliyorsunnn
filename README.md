# Kulak Kabarığı 🎧
Yapımcı: **Arda Avşar**

İki arkadaşın Spotify'daki dinleme verisine bakarak "arkadaşın hangisini daha çok dinledi?" sorularını soran, telefondan oynanan çevrimiçi quiz.

## Nasıl oynanır
1. Oyuncu 1 Spotify ile bağlanır, **Oda kur**'a basar, davet linkini arkadaşına yollar.
2. Oyuncu 2 linke tıklar, Spotify ile bağlanır ve otomatik odaya girer.
3. Sorular, sırayla birinin en çok dinlediği 50 sanatçıdan (son ~6 ay) üretilir.
4. Sorulan kişi **kendi gerçek cevabını**, diğeri **tahminini** işaretler. İkisi aynıysa tahmin eden **+1 puan** alır.
5. 10 tur sonunda skor açıklanır. Spotify'ın gerçekte ne dediği her turun sonunda gösterilir.

## Kurulum (adım adım)

### 1) Spotify uygulaması oluştur
1. https://developer.spotify.com/dashboard adresine gir, **Create app** de.
2. **Redirect URI** alanına şunu ekle (Adım 3'te yayın adresini alınca ikinciyi de ekleyeceksin):
   - Yerel deneme: `http://127.0.0.1:3000/callback`
   - Yayında: `https://SENIN-ADRESIN.onrender.com/callback`
3. **Web API** seçeneğini işaretle, kaydet.
4. Ayarlardan **Client ID** ve **Client secret** değerlerini al.
5. **User Management** bölümüne, oynayacak her arkadaşının Spotify hesabının adını ve e-postasını ekle.
   > Önemli: Geliştirme modundaki Spotify uygulamalarına yalnızca bu listedeki kişiler giriş yapabilir ve listenin boyutu çok sınırlıdır (topluluk paylaşımlarına göre 5 kişi). Güncel limiti panelde kontrol et. Herkese açmak için Spotify'dan "extended quota" onayı gerekir, bu onay şu an için şirket/ölçek şartları istiyor.

### 2) Bilgisayarında dene
```bash
npm install
cp .env.example .env     # içine Client ID ve Secret'i yaz
export $(cat .env | xargs)
npm start
```
Tarayıcıda **http://127.0.0.1:3000** aç (`localhost` değil, `127.0.0.1` kullan; Redirect URI ile aynı olmalı).

### 3) İnternette yayınla (Render örneği)
1. Klasörü bir GitHub deposuna yükle.
2. https://render.com → **New → Web Service** → depoyu seç.
3. Build Command: `npm install`  |  Start Command: `npm start`
4. Environment bölümüne şunları ekle:
   - `SPOTIFY_CLIENT_ID`
   - `SPOTIFY_CLIENT_SECRET`
   - `BASE_URL` = Render'ın verdiği adres (örn. `https://kulak-kabarigi.onrender.com`, sonunda `/` yok)
5. Spotify panelinde Redirect URI olarak `BASE_URL + /callback` ekle.
6. Yayın adresini arkadaşlarına gönder.

## Bilmen gerekenler
- Odalar sunucu belleğinde tutulur. Sunucu yeniden başlarsa açık odalar kaybolur. Ücretsiz Render planı uyuyabilir, ilk açılış yavaş olabilir.
- Spotify erişim anahtarı saklanmaz. Sadece sanatçı adları, görselleri ve görünen ad geçici olarak bellekte durur.
- Sorular "en çok dinlenen sanatçılar" sıralamasına dayanır. Spotify gerçek dinlenme sayısı vermez, sıra verir.
