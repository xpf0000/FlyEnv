# Assemble only public assets from the five CI artifacts. Paths are relative to the checkout.
require 'digest'
require 'fileutils'
require 'json'
require 'time'
require 'yaml'

artifacts, output = ARGV
version = JSON.parse(File.read('package.json')).fetch('version')
abort 'Expected a stable X.Y.Z version' unless /\A\d+\.\d+\.\d+\z/.match?(version)
Dir.mkdir(output)
app = "FlyEnv-#{version}"
setup = "FlyEnv-Setup-#{version}.exe"
portable = "FlyEnv-Portable-#{version}.exe"
zip = "#{app}-mac.zip"
arm_zip = "#{app}-arm64-mac.zip"
dmg = "#{app}.dmg"
arm_dmg = "#{app}-arm64.dmg"

packages = {
  'FlyEnv-macOS-x64' => [zip, dmg],
  'FlyEnv-macOS-arm64' => [arm_zip, arm_dmg],
  'packages-x64' => ["#{app}-x64.deb", "#{app}-x64.rpm"],
  'packages-arm64' => ["#{app}-arm64.deb", "#{app}-arm64.rpm"],
  'FlyEnv-Windows-x64' => [setup, portable]
}
packages.each do |artifact, files|
  assets = files + files.grep(/\.(zip|dmg)\z/).map { |name| "#{name}.blockmap" }
  assets.concat(["#{setup}.blockmap", 'latest.yml']) if files.include?(setup)
  assets.each do |name|
    directory = artifact == 'FlyEnv-Windows-x64' && name.end_with?('.exe') ? 'signed' : '.'
    file = File.join(artifacts, artifact, directory, name)
    abort "Missing or empty release asset: #{file}" unless File.file?(file) && File.size?(file)
    FileUtils.mv(file, File.join(output, name))
  end
end

channels = {
  'latest-mac.yml' => [zip, arm_zip, dmg, arm_dmg],
  'latest-mac-arm64.yml' => [arm_zip, arm_dmg],
  'latest-linux.yml' => packages.fetch('packages-x64'),
  'latest-linux-arm64.yml' => packages.fetch('packages-arm64')
}
release_date = Time.now.utc.iso8601(3)
channels.each do |channel, names|
  files = names.map do |name|
    path = File.join(output, name)
    { 'url' => name, 'sha512' => Digest::SHA512.file(path).base64digest, 'size' => File.size(path) }
  end
  manifest = { 'version' => version, 'files' => files, 'path' => names.first,
               'sha512' => files.first.fetch('sha512'), 'releaseDate' => release_date }
  File.write(File.join(output, channel), YAML.dump(manifest))
end
