from flask import Flask, render_template, send_file, request, jsonify
from os import path
from subprocess import run
from api import api as api_blueprint

app = Flask(__name__)
app.register_blueprint(api_blueprint)
#PATH = '/data/data/com.termux/files/home/storage/shared/Pictures/termux'
PATH = './'
@app.route('/')
@app.route('/<path:path>')
def index(path=''):
    """Render the main application page for the requested path."""
    print(f"Rendering page for path: {path}")
    return render_template('index.html')

@app.route('/pages/<path:path>')
def serve_page(path):
    """Render a named page template, or return 404 if it does not exist."""
    print(f"Serving page for path: {path}")
    try:
        return render_template(f'pages/{path}.html')
    except FileNotFoundError:
        return "Page not found", 404

@app.route('/test/<page>')
def cameras(page):
    """Render the template requested by the test route."""
    return render_template(page)


@app.route('/image-upload', methods=['POST'])
def save_image():
    """Save the uploaded image in the configured upload directory."""
    f = request.files.get('kep');
    if f is None or f.filename == '':
        return jsonify(error='hiba')
    f.save(path.join(PATH,f.filename))
    #run(["termux-media-scan", PATH])
    return jsonify(error='none')


if __name__ == '__main__':
    #app.run(debug=True, ssl_context='adhoc', host='0.0.0.0', port=5000)
    app.run(debug=True, host='0.0.0.0', port=5000)

