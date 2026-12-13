git clone -b main https://ZOZOliv:***@github.com/ZOZOliv/RecyBook.git
docker build -t recybook ./RecyBook
docker run -d -p 8080:3000 -v recybook-data:/app/data --name recybook recybook
